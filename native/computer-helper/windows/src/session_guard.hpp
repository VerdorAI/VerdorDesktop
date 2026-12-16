#pragma once

#include <windows.h>
#include <wtsapi32.h>

#include <algorithm>
#include <cctype>
#include <cstdint>
#include <mutex>
#include <string>
#include <vector>

namespace verdor::win {

struct SessionSecurityInfo {
  bool active_console = false;
  bool screen_locked = false;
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

  info.screen_locked = is_input_desktop_locked_or_uac();
  info.self_elevated = is_process_elevated_or_high_il(GetCurrentProcessId());

  if (!info.active_console) {
    info.missing_requirements.push_back("active_console_session");
  }
  if (info.screen_locked) {
    info.missing_requirements.push_back("screen_locked_or_uac_desktop");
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
