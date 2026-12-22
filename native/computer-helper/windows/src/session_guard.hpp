#pragma once

#include <windows.h>
#include <winternl.h>
#include <wtsapi32.h>
#include <tlhelp32.h>

#include <algorithm>
#include <atomic>
#include <cctype>
#include <cstdint>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

namespace verdor::win {

struct SessionSecurityInfo {
  bool active_console = false;
  bool screen_locked = false;
  bool uac_active = false;
  bool self_elevated = false;
  std::string session_type = "headless";
  std::string signing_subject = "unsigned";
  std::vector<std::string> missing_requirements;
};

inline std::string wide_to_utf8(const std::wstring& w) {
  if (w.empty()) return {};
  int bytes = WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
  if (bytes <= 0) return {};
  std::string out(static_cast<size_t>(bytes), '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), out.data(), bytes, nullptr, nullptr);
  return out;
}

inline std::wstring utf8_to_wide(const std::string& s) {
  if (s.empty()) return {};
  int chars = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
  if (chars <= 0) return {};
  std::wstring out(static_cast<size_t>(chars), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), chars);
  return out;
}

inline std::string to_lower_ascii(std::string s) {
  std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) {
    return static_cast<char>(std::tolower(c));
  });
  return s;
}

inline bool is_process_elevated_or_high_il(DWORD pid) {
  HANDLE proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!proc) {
    // Fail closed: inability to query process typically indicates higher UIPI / protected process.
    return true;
  }
  HANDLE token = nullptr;
  if (!OpenProcessToken(proc, TOKEN_QUERY, &token)) {
    CloseHandle(proc);
    return true;
  }

  bool elevated = false;
  TOKEN_ELEVATION te{};
  DWORD ret_len = 0;
  if (GetTokenInformation(token, TokenElevation, &te, sizeof(te), &ret_len)) {
    if (te.TokenIsElevated != 0) {
      elevated = true;
    }
  }

  if (!elevated) {
    BYTE buf[256]{};
    if (GetTokenInformation(token, TokenIntegrityLevel, buf, sizeof(buf), &ret_len)) {
      const auto* tml = reinterpret_cast<const TOKEN_MANDATORY_LABEL*>(buf);
      if (tml->Label.Sid) {
        UCHAR sub_count = *GetSidSubAuthorityCount(tml->Label.Sid);
        if (sub_count > 0) {
          DWORD rid = *GetSidSubAuthority(tml->Label.Sid, sub_count - 1);
          if (rid >= SECURITY_MANDATORY_HIGH_RID) {
            elevated = true;
          }
        }
      }
    }
  }

  CloseHandle(token);
  CloseHandle(proc);
  return elevated;
}

struct ProcessSnapshotEntry {
  DWORD session_id = 0xFFFFFFFF;
  std::wstring image_name;
};

// 通过 NtQuerySystemInformation(SystemProcessInformation) 直接从内核进程表读取 PID -> (SessionId, ImageName)。
// 不依赖 OpenProcess / ProcessIdToSessionId，在非提权 Medium IL 下也能准确识别 SYSTEM 权限的 consent.exe / LogonUI.exe 及高 IL 提权应用。
inline bool snapshot_system_processes(std::unordered_map<DWORD, ProcessSnapshotEntry>& out) {
  out.clear();
  HMODULE ntdll = GetModuleHandleW(L"ntdll.dll");
  if (!ntdll) return false;
  using NtQuerySystemInformationFn = NTSTATUS(NTAPI*)(SYSTEM_INFORMATION_CLASS, PVOID, ULONG, PULONG);
  auto query_fn = reinterpret_cast<NtQuerySystemInformationFn>(
      reinterpret_cast<void*>(GetProcAddress(ntdll, "NtQuerySystemInformation")));
  if (!query_fn) return false;

  constexpr NTSTATUS kStatusInfoLengthMismatch = static_cast<NTSTATUS>(0xC0000004L);
  constexpr size_t kMaxBufferBytes = 64ULL * 1024ULL * 1024ULL;
  size_t buf_size = 256ULL * 1024ULL;
  std::vector<uint8_t> buf;

  NTSTATUS status = kStatusInfoLengthMismatch;
  for (int attempt = 0; attempt < 6; ++attempt) {
    buf.resize(buf_size);
    ULONG returned = 0;
    status = query_fn(SystemProcessInformation, buf.data(), static_cast<ULONG>(buf.size()), &returned);
    if (NT_SUCCESS(status)) {
      break;
    }
    if (status != kStatusInfoLengthMismatch) {
      return false;
    }
    size_t next_size = std::max(buf_size * 2ULL, static_cast<size_t>(returned) + 65536ULL);
    if (next_size > kMaxBufferBytes) {
      return false;
    }
    buf_size = next_size;
  }
  if (!NT_SUCCESS(status)) return false;

  size_t offset = 0;
  while (offset + sizeof(SYSTEM_PROCESS_INFORMATION) <= buf.size()) {
    const auto* spi = reinterpret_cast<const SYSTEM_PROCESS_INFORMATION*>(buf.data() + offset);
    const DWORD pid = static_cast<DWORD>(reinterpret_cast<uintptr_t>(spi->UniqueProcessId));
    if (pid != 0) {
      ProcessSnapshotEntry item;
      item.session_id = static_cast<DWORD>(spi->SessionId);
      if (spi->ImageName.Buffer && spi->ImageName.Length > 0) {
        const size_t wchar_len = static_cast<size_t>(spi->ImageName.Length) / sizeof(wchar_t);
        item.image_name.assign(spi->ImageName.Buffer, wchar_len);
      }
      out.emplace(pid, std::move(item));
    }
    if (spi->NextEntryOffset == 0) break;
    if (static_cast<size_t>(spi->NextEntryOffset) > buf.size() - offset) break;
    offset += static_cast<size_t>(spi->NextEntryOffset);
  }
  return !out.empty();
}

inline bool is_session_unlocked_wts(DWORD session) {
  LPWSTR raw = nullptr;
  DWORD bytes = 0;
  if (!WTSQuerySessionInformationW(WTS_CURRENT_SERVER_HANDLE, session, WTSSessionInfoEx, &raw, &bytes)) {
    return false;
  }
  const auto* info = reinterpret_cast<const WTSINFOEXW*>(raw);
  const bool unlocked = info && bytes >= sizeof(WTSINFOEXW) && info->Level == 1 &&
      info->Data.WTSInfoExLevel1.SessionFlags == WTS_SESSIONSTATE_UNLOCK;
  WTSFreeMemory(raw);
  return unlocked;
}

struct PromptProcessEvidence {
  bool consent = false;
  bool logon = false;
  bool reliable = false;
};

inline PromptProcessEvidence probe_session_prompt_processes(DWORD session) {
  PromptProcessEvidence ev;
  std::unordered_map<DWORD, ProcessSnapshotEntry> procs;
  if (snapshot_system_processes(procs)) {
    ev.reliable = true;
    for (const auto& [pid, entry] : procs) {
      (void)pid;
      if (entry.session_id != session || entry.image_name.empty()) continue;
      if (_wcsicmp(entry.image_name.c_str(), L"consent.exe") == 0) {
        ev.consent = true;
      } else if (_wcsicmp(entry.image_name.c_str(), L"LogonUI.exe") == 0) {
        ev.logon = true;
      }
    }
    return ev;
  }

  // 回退路径：若 NtQuerySystemInformation 异常不可用，使用 Toolhelp；任何无法确认归属的 LogonUI.exe 一律 fail-closed。
  HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  if (snapshot == INVALID_HANDLE_VALUE) return ev;
  ev.reliable = true;
  PROCESSENTRY32W entry{};
  entry.dwSize = sizeof(entry);
  for (BOOL ok = Process32FirstW(snapshot, &entry); ok; ok = Process32NextW(snapshot, &entry)) {
    const bool prompt = _wcsicmp(entry.szExeFile, L"consent.exe") == 0;
    const bool logon_ui = !prompt && _wcsicmp(entry.szExeFile, L"LogonUI.exe") == 0;
    if (!prompt && !logon_ui) continue;
    DWORD owner = 0;
    if (!ProcessIdToSessionId(entry.th32ProcessID, &owner)) {
      if (logon_ui) ev.logon = true;  // Fail closed: 绝不跳过无法查会话的 LogonUI.exe
      continue;
    }
    if (owner != session) continue;
    if (prompt) ev.consent = true;
    else ev.logon = true;
  }
  CloseHandle(snapshot);
  return ev;
}

inline std::atomic<uint64_t>& last_uac_consent_seen_ms() {
  static std::atomic<uint64_t> ts{0};
  return ts;
}

inline bool is_input_desktop_locked_or_uac() {
  HDESK desk = OpenInputDesktop(0, FALSE, DESKTOP_READOBJECTS);
  if (!desk) {
    // Secure desktop (Winlogon / UAC) or lock screen denies standard OpenInputDesktop.
    return true;
  }
  wchar_t name[128]{};
  DWORD needed = 0;
  bool locked = true;
  if (GetUserObjectInformationW(desk, UOI_NAME, name, sizeof(name), &needed)) {
    if (_wcsicmp(name, L"Default") == 0) {
      locked = false;
    }
  }
  CloseDesktop(desk);
  return locked;
}

enum class InaccessibleDesktopKind {
  Normal,
  UacActive,
  ScreenLocked,
};

// 仅凭同会话 WTS_SESSIONSTATE_UNLOCK + consent.exe（且无 LogonUI.exe）正向证据判定 UAC；
// 并用 1500ms 退出宽限期与 60ms 进入重采样消除 consent.exe 启停与 SwitchDesktop(Default) 之间的时间差竞态。
inline InaccessibleDesktopKind classify_inaccessible_desktop(DWORD session) {
  constexpr uint64_t kUacDismissGraceMs = 1500ULL;
  if (!is_session_unlocked_wts(session)) {
    last_uac_consent_seen_ms().store(0, std::memory_order_relaxed);
    return InaccessibleDesktopKind::ScreenLocked;
  }

  const auto ev = probe_session_prompt_processes(session);
  if (!ev.reliable || ev.logon) {
    last_uac_consent_seen_ms().store(0, std::memory_order_relaxed);
    return InaccessibleDesktopKind::ScreenLocked;
  }
  const uint64_t now = GetTickCount64();
  if (ev.consent) {
    last_uac_consent_seen_ms().store(now, std::memory_order_relaxed);
    return InaccessibleDesktopKind::UacActive;
  }

  // UAC 刚关闭：consent.exe 常比 appinfo SwitchDesktop(Default) 早退出 20-200ms。
  const uint64_t prev = last_uac_consent_seen_ms().load(std::memory_order_relaxed);
  if (prev != 0 && now >= prev && (now - prev) <= kUacDismissGraceMs) {
    return InaccessibleDesktopKind::UacActive;
  }

  // UAC 刚弹出瞬间：先切换安全桌面再拉起 consent.exe，短等 60ms 重采样一次后再 fail-closed。
  Sleep(60);
  if (!is_input_desktop_locked_or_uac()) {
    last_uac_consent_seen_ms().store(0, std::memory_order_relaxed);
    return InaccessibleDesktopKind::Normal;
  }
  if (!is_session_unlocked_wts(session)) {
    last_uac_consent_seen_ms().store(0, std::memory_order_relaxed);
    return InaccessibleDesktopKind::ScreenLocked;
  }
  const auto ev_retry = probe_session_prompt_processes(session);
  if (ev_retry.reliable && ev_retry.consent && !ev_retry.logon) {
    last_uac_consent_seen_ms().store(GetTickCount64(), std::memory_order_relaxed);
    return InaccessibleDesktopKind::UacActive;
  }
  last_uac_consent_seen_ms().store(0, std::memory_order_relaxed);
  return InaccessibleDesktopKind::ScreenLocked;
}

inline SessionSecurityInfo inspect_session_security(bool wgc_supported) {
  SessionSecurityInfo info;
  DWORD self_session = 0xFFFFFFFF;
  ProcessIdToSessionId(GetCurrentProcessId(), &self_session);
  DWORD active_console = WTSGetActiveConsoleSessionId();

  USHORT wts_proto = 0;
  LPWSTR proto_buf = nullptr;
  DWORD proto_bytes = 0;
  if (WTSQuerySessionInformationW(WTS_CURRENT_SERVER_HANDLE, self_session, WTSClientProtocolType, &proto_buf, &proto_bytes)) {
    if (proto_bytes >= sizeof(USHORT) && proto_buf) {
      wts_proto = *reinterpret_cast<const USHORT*>(proto_buf);
    }
    WTSFreeMemory(proto_buf);
  }

  if (self_session != 0xFFFFFFFF && self_session == active_console && wts_proto == 0) {
    info.active_console = true;
    info.session_type = "console";
  } else if (wts_proto == 2) {
    info.active_console = false;
    info.session_type = "rdp";
  } else {
    info.active_console = false;
    info.session_type = "headless";
  }

  if (is_input_desktop_locked_or_uac()) {
    if (!info.active_console) {
      last_uac_consent_seen_ms().store(0, std::memory_order_relaxed);
      info.screen_locked = true;
    } else {
      const auto kind = classify_inaccessible_desktop(self_session);
      if (kind == InaccessibleDesktopKind::UacActive) {
        info.uac_active = true;
        info.missing_requirements.push_back("awaiting_elevation");
      } else if (kind == InaccessibleDesktopKind::ScreenLocked) {
        info.screen_locked = true;
      }
    }
  } else {
    last_uac_consent_seen_ms().store(0, std::memory_order_relaxed);
  }
  info.self_elevated = is_process_elevated_or_high_il(GetCurrentProcessId());

  if (!info.active_console) {
    info.missing_requirements.push_back("active_console_session");
  }
  if (info.screen_locked) {
    info.missing_requirements.push_back("screen_locked");
  }
  if (!wgc_supported) {
    info.missing_requirements.push_back("windows_graphics_capture_unavailable");
  }
  return info;
}

class GraphicalSessionMutex {
 public:
  ~GraphicalSessionMutex() { release(); }

  bool acquire(const std::string& optional_lock_path, std::string& out_error_code, std::string& out_error_msg) {
    std::lock_guard<std::mutex> lock(mu_);
    if (mutex_handle_) {
      return true;
    }

    HANDLE h = CreateMutexW(nullptr, FALSE, L"Local\\VerdorComputerHelperLock");
    if (!h) {
      out_error_code = "lock_io_failed";
      out_error_msg = "Failed to create Local\\VerdorComputerHelperLock mutex";
      return false;
    }

    DWORD wait_rc = WaitForSingleObject(h, 0);
    if (wait_rc != WAIT_OBJECT_0 && wait_rc != WAIT_ABANDONED) {
      CloseHandle(h);
      out_error_code = "lock_busy";
      out_error_msg = "Another active Computer Use lease holds the local graphical session lock";
      return false;
    }

    if (!optional_lock_path.empty()) {
      std::wstring wpath = utf8_to_wide(optional_lock_path);
      DWORD attrs = GetFileAttributesW(wpath.c_str());
      if (attrs != INVALID_FILE_ATTRIBUTES && (attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0) {
        ReleaseMutex(h);
        CloseHandle(h);
        out_error_code = "invalid_lock_path";
        out_error_msg = "Refusing reparse point lock path";
        return false;
      }
      HANDLE fh = CreateFileW(wpath.c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
      if (fh == INVALID_HANDLE_VALUE) {
        DWORD err = GetLastError();
        ReleaseMutex(h);
        CloseHandle(h);
        out_error_code = (err == ERROR_SHARING_VIOLATION) ? "lock_busy" : "lock_io_failed";
        out_error_msg = "Failed to acquire file session lock";
        return false;
      }
      file_handle_ = fh;
    }

    mutex_handle_ = h;
    return true;
  }

  void release() {
    std::lock_guard<std::mutex> lock(mu_);
    if (file_handle_ != INVALID_HANDLE_VALUE) {
      CloseHandle(file_handle_);
      file_handle_ = INVALID_HANDLE_VALUE;
    }
    if (mutex_handle_) {
      ReleaseMutex(mutex_handle_);
      CloseHandle(mutex_handle_);
      mutex_handle_ = nullptr;
    }
  }

 private:
  std::mutex mu_;
  HANDLE mutex_handle_ = nullptr;
  HANDLE file_handle_ = INVALID_HANDLE_VALUE;
};

}  // namespace verdor::win
