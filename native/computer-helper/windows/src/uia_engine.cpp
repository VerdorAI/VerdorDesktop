#include <windows.h>
#include <UIAutomation.h>
#include <dwmapi.h>
#include <psapi.h>
#include <wincrypt.h>

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstdio>
#include <memory>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "json_codec.hpp"
#include "protocol.hpp"
#include "session_guard.hpp"
#include "uia_engine.hpp"

namespace verdor::win {

struct WgcProbeResult {
  bool supported = false;
  std::string reason;
};

WgcProbeResult probe_wgc_runtime();

namespace {

template <typename T>
class ComPtr {
 public:
  ComPtr() = default;
  ~ComPtr() { reset(); }
  ComPtr(const ComPtr& other) : ptr_(other.ptr_) {
    if (ptr_) ptr_->AddRef();
  }
  ComPtr& operator=(const ComPtr& other) {
    if (this != &other) {
      reset();
      ptr_ = other.ptr_;
      if (ptr_) ptr_->AddRef();
    }
    return *this;
  }
  ComPtr(ComPtr&& other) noexcept : ptr_(other.ptr_) { other.ptr_ = nullptr; }
  ComPtr& operator=(ComPtr&& other) noexcept {
    if (this != &other) {
      reset();
      ptr_ = other.ptr_;
      other.ptr_ = nullptr;
    }
    return *this;
  }

  void reset() {
    if (ptr_) {
      ptr_->Release();
      ptr_ = nullptr;
    }
  }

  T* get() const { return ptr_; }
  T** put() {
    reset();
    return &ptr_;
  }
  T* operator->() const { return ptr_; }
  explicit operator bool() const { return ptr_ != nullptr; }

 private:
  T* ptr_ = nullptr;
};

std::string generate_opaque_ref(const char* prefix) {
  std::array<uint8_t, 8> bytes{};
  bool seeded = false;
  HCRYPTPROV prov = 0;
  if (CryptAcquireContextW(&prov, nullptr, nullptr, PROV_RSA_FULL, CRYPT_VERIFYCONTEXT)) {
    seeded = CryptGenRandom(prov, static_cast<DWORD>(bytes.size()), bytes.data()) != FALSE;
    CryptReleaseContext(prov, 0);
  }
  if (!seeded) {
    uint64_t t = GetTickCount64() ^ reinterpret_cast<uintptr_t>(&bytes);
    for (size_t i = 0; i < bytes.size(); ++i) {
      bytes[i] = static_cast<uint8_t>((t >> (i * 8)) & 0xFF);
    }
  }
  char hex[17]{};
  for (size_t i = 0; i < bytes.size(); ++i) {
    std::snprintf(hex + i * 2, 3, "%02x", bytes[i]);
  }
  return std::string(prefix) + "_" + hex;
}

bool is_denied_app(const std::string& exe_name_lower, const std::string& title_lower) {
  static const std::unordered_set<std::string> kDeniedExes = {
      // Browsers
      "chrome.exe",
      "msedge.exe",
      "firefox.exe",
      "brave.exe",
      "opera.exe",
      "vivaldi.exe",
      "arc.exe",
      "chromium.exe",
      "safari.exe",
      "zen.exe",
      // Verdor itself
      "verdor.exe",
      "verdordesktop.exe",
      "verdor-computer-helper.exe",
      // Terminals
      "cmd.exe",
      "powershell.exe",
      "pwsh.exe",
      "windowsterminal.exe",
      "wt.exe",
      "alacritty.exe",
      "wezterm-gui.exe",
      "kitty.exe",
      "hyper.exe",
      "conhost.exe",
      // System Settings & Credential / Password managers
      "systemsettings.exe",
      "control.exe",
      "1password.exe",
      "bitwarden.exe",
      "keepassxc.exe",
      "lastpass.exe",
      "dashlane.exe",
      "credentialuibroker.exe",
      "consent.exe",
  };
  if (kDeniedExes.count(exe_name_lower) > 0) {
    return true;
  }
  if (title_lower == "verdor" || title_lower == "system settings" || title_lower == "windows security") {
    return true;
  }
  return false;
}

std::string query_process_exe_basename(DWORD pid) {
  HANDLE proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!proc) return "";
  wchar_t buf[MAX_PATH * 2]{};
  DWORD size = static_cast<DWORD>(std::size(buf));
  std::string result;
  if (QueryFullProcessImageNameW(proc, 0, buf, &size)) {
    std::wstring full(buf, size);
    size_t pos = full.find_last_of(L"\\/");
    std::wstring base = (pos == std::wstring::npos) ? full : full.substr(pos + 1);
    result = to_lower_ascii(wide_to_utf8(base));
  }
  CloseHandle(proc);
  return result;
}

std::string query_process_creation_id(DWORD pid) {
  HANDLE proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!proc) return "";
  FILETIME create_ft{}, exit_ft{}, kernel_ft{}, user_ft{};
  std::string out;
  if (GetProcessTimes(proc, &create_ft, &exit_ft, &kernel_ft, &user_ft)) {
    uint64_t ticks = (static_cast<uint64_t>(create_ft.dwHighDateTime) << 32) | create_ft.dwLowDateTime;
    out = std::to_string(ticks);
  }
  CloseHandle(proc);
  return out;
}

protocol::BoundsDip rect_to_dip(HWND hwnd, const RECT& px_rect) {
  UINT dpi = GetDpiForWindow(hwnd);
  if (dpi == 0) dpi = 96;
  double scale = 96.0 / static_cast<double>(dpi);
  return protocol::BoundsDip{
      static_cast<double>(px_rect.left) * scale,
      static_cast<double>(px_rect.top) * scale,
      static_cast<double>(px_rect.right - px_rect.left) * scale,
      static_cast<double>(px_rect.bottom - px_rect.top) * scale,
  };
}

std::string bstr_to_utf8(BSTR bstr) {
  if (!bstr) return {};
  UINT len = SysStringLen(bstr);
  if (len == 0) return {};
  return wide_to_utf8(std::wstring(bstr, len));
}

std::string map_uia_role(CONTROLTYPEID ct, bool is_password) {
  if (is_password) return "password_field";
  switch (ct) {
    case UIA_ButtonControlTypeId: return "button";
    case UIA_EditControlTypeId: return "text_field";
    case UIA_DocumentControlTypeId: return "text_field";
    case UIA_CheckBoxControlTypeId: return "checkbox";
    case UIA_RadioButtonControlTypeId: return "radio";
    case UIA_MenuItemControlTypeId: return "menu_item";
    case UIA_HyperlinkControlTypeId: return "link";
    case UIA_TextControlTypeId: return "static_text";
    case UIA_ComboBoxControlTypeId: return "combo_box";
    case UIA_TabItemControlTypeId: return "tab";
    case UIA_WindowControlTypeId: return "window";
    default: return "control";
  }
}

bool is_pressable_role(const std::string& role) {
  return role == "button" || role == "checkbox" || role == "radio" || role == "menu_item" || role == "link" ||
         role == "tab";
}

struct SnapshotNodeEntry {
  std::string ref;
  ComPtr<IUIAutomationElement> element;
  std::vector<int> runtime_id;
  std::string canonical_role;
  std::vector<std::string> allowed_actions;
  std::optional<std::string> baseline_value;
};

struct ActiveSnapshot {
  std::string snapshot_id;
  std::unordered_map<std::string, SnapshotNodeEntry> refs;
  std::vector<int> focused_runtime_id;
  std::vector<std::pair<ComPtr<IUIAutomationElement>, std::string>> tracked_values;
};

struct BoundWindowContext {
  std::string lease_id;
  std::string fingerprint;
  std::string target_alias;
  std::string app_id;
  std::string app_name;
  std::string window_title;
  DWORD pid = 0;
  std::string launch_id;
  HWND hwnd = nullptr;
  ComPtr<IUIAutomationElement> window_element;
};

}  // namespace

struct UIAEngine::Impl {
  explicit Impl(protocol::RequestRegistry& reg)
      : registry(reg), self_pid(GetCurrentProcessId()), wgc_probe(probe_wgc_runtime()) {
    CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    CoCreateInstance(__uuidof(CUIAutomation), nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(automation.put()));
  }

  ~Impl() {
    release_all();
    automation.reset();
    CoUninitialize();
  }

  void release_all() {
    bound.reset();
    current_snapshot.reset();
    registry.abort_all();
    session_mutex.release();
  }

  static json::Object act_err(const std::string& delivery, const std::string& code, const std::string& msg) {
    return json::Object{
        {"ok", false},
        {"delivery", delivery},
        {"error_code", code},
        {"error_message", msg},
    };
  }

  static bool parse_win_fingerprint(const std::string& fp, DWORD& out_pid, std::string& out_launch, HWND& out_hwnd) {
    size_t p1 = fp.find(':');
    if (p1 == std::string::npos || fp.substr(0, p1) != "win") return false;
    size_t p2 = fp.find(':', p1 + 1);
    if (p2 == std::string::npos) return false;
    size_t p3 = fp.find(':', p2 + 1);
    if (p3 == std::string::npos) return false;
    if (fp.find(':', p3 + 1) != std::string::npos) return false;

    try {
      out_pid = static_cast<DWORD>(std::stoul(fp.substr(p1 + 1, p2 - p1 - 1)));
      out_launch = fp.substr(p2 + 1, p3 - p2 - 1);
      unsigned long long hwnd_val = std::stoull(fp.substr(p3 + 1), nullptr, 16);
      out_hwnd = reinterpret_cast<HWND>(static_cast<uintptr_t>(hwnd_val));
    } catch (...) {
      return false;
    }
    return out_pid != 0 && !out_launch.empty() && out_hwnd != nullptr;
  }

  bool verify_bound_window(protocol::BoundsDip& out_bounds, bool& out_frontmost,
                           std::string& err_code, std::string& err_msg) {
    auto sec = inspect_session_security(wgc_probe.supported);
    if (!sec.active_console) {
      err_code = "session_unavailable";
      err_msg = "Graphical session no longer active console";
      return false;
    }
    if (sec.screen_locked) {
      err_code = "screen_locked";
      err_msg = "Screen locked or UAC desktop active";
      return false;
    }
    if (!IsWindow(bound->hwnd)) {
      err_code = "target_lost";
      err_msg = "Bound HWND closed";
      return false;
    }
    DWORD pid = 0;
    GetWindowThreadProcessId(bound->hwnd, &pid);
    if (pid != bound->pid) {
      err_code = "target_lost";
      err_msg = "Bound HWND PID changed";
      return false;
    }
    if (is_process_elevated_or_high_il(pid)) {
      err_code = "elevated_target";
      err_msg = "Target became elevated or protected";
      return false;
    }
    if (query_process_creation_id(pid) != bound->launch_id) {
      err_code = "target_lost";
      err_msg = "Process launch timestamp mismatch";
      return false;
    }

    RECT rect{};
    GetWindowRect(bound->hwnd, &rect);
    out_bounds = rect_to_dip(bound->hwnd, rect);
    out_frontmost = (GetForegroundWindow() == bound->hwnd);
    return true;
  }

  static bool is_uia_password(IUIAutomationElement* el) {
    BOOL is_pw = FALSE;
    return SUCCEEDED(el->get_CurrentIsPassword(&is_pw)) && is_pw;
  }

  static std::vector<int> read_runtime_id(IUIAutomationElement* el) {
    SAFEARRAY* sa = nullptr;
    std::vector<int> out;
    if (SUCCEEDED(el->GetRuntimeId(&sa)) && sa) {
      LONG lb = 0, ub = -1;
      if (SUCCEEDED(SafeArrayGetLBound(sa, 1, &lb)) && SUCCEEDED(SafeArrayGetUBound(sa, 1, &ub))) {
        for (LONG i = lb; i <= ub; ++i) {
          int val = 0;
          if (SUCCEEDED(SafeArrayGetElement(sa, &i, &val))) {
            out.push_back(val);
          }
        }
      }
      SafeArrayDestroy(sa);
    }
    return out;
  }

  void walk_uia_tree(IUIAutomationTreeWalker* walker, IUIAutomationElement* el, HWND root_hwnd,
                     int depth, const protocol::MonotonicDeadline& deadline,
                     json::Array& nodes_arr, ActiveSnapshot& snap,
                     size_t& used_bytes, bool& truncated, std::string& truncated_reason) {
    if (!el || truncated || deadline.expired()) {
      if (!truncated && deadline.expired()) {
        truncated = true;
        truncated_reason = "deadline_exceeded";
      }
      return;
    }
    if (depth > protocol::kMaxObserveDepth) {
      truncated = true;
      truncated_reason = "max_depth";
      return;
    }
    if (nodes_arr.size() >= protocol::kMaxObserveNodes) {
      truncated = true;
      truncated_reason = "max_nodes";
      return;
    }

    bool is_pw = is_uia_password(el);
    CONTROLTYPEID ct = 0;
    el->get_CurrentControlType(&ct);
    std::string role = map_uia_role(ct, is_pw);

    BSTR name_b = nullptr;
    std::string label;
    if (SUCCEEDED(el->get_CurrentName(&name_b)) && name_b) {
      label = bstr_to_utf8(name_b);
      SysFreeString(name_b);
    }

    std::optional<std::string> val_opt;
    std::vector<std::string> actions;
    if (!is_pw) {
      ComPtr<IUIAutomationValuePattern> vp;
      if (SUCCEEDED(el->GetCurrentPatternAs(UIA_ValuePatternId, IID_PPV_ARGS(vp.put()))) && vp) {
        BSTR v_b = nullptr;
        if (SUCCEEDED(vp->get_CurrentValue(&v_b)) && v_b) {
          std::string s = bstr_to_utf8(v_b);
          SysFreeString(v_b);
          if (!s.empty()) val_opt = s;
        }
        BOOL ro = TRUE;
        if (role == "text_field" && SUCCEEDED(vp->get_CurrentIsReadOnly(&ro)) && !ro) {
          actions.push_back("set_value");
        }
      }
      if (is_pressable_role(role)) {
        ComPtr<IUIAutomationInvokePattern> ip;
        if (SUCCEEDED(el->GetCurrentPatternAs(UIA_InvokePatternId, IID_PPV_ARGS(ip.put()))) && ip) {
          actions.push_back("press");
        }
      }
    }

    if (depth > 0 && (!actions.empty() || !label.empty() || val_opt.has_value() || is_pw)) {
      size_t est = role.size() + label.size() + (val_opt ? val_opt->size() : 0) + 64;
      if (used_bytes + est > protocol::kMaxObserveTextBytes) {
        truncated = true;
        truncated_reason = "max_text_bytes";
        return;
      }
      used_bytes += est;

      std::string ref = generate_opaque_ref("r");
      json::Array acts_arr;
      if (!is_pw) {
        for (const auto& a : actions) acts_arr.emplace_back(a);
      }
      json::Object node_obj{
          {"ref", ref},
          {"role", role},
          {"label", label},
          {"actions", std::move(acts_arr)},
      };
      if (!is_pw && val_opt.has_value()) {
        node_obj["value"] = *val_opt;
      }
      RECT br{};
      if (SUCCEEDED(el->get_CurrentBoundingRectangle(&br))) {
        node_obj["bounds_dip"] = rect_to_dip(root_hwnd, br).to_json();
      }
      nodes_arr.emplace_back(std::move(node_obj));

      SnapshotNodeEntry entry;
      entry.ref = ref;
      el->AddRef();
      ComPtr<IUIAutomationElement> el_ref;
      *el_ref.put() = el;
      entry.element = el_ref;
      entry.runtime_id = read_runtime_id(el);
      entry.canonical_role = role;
      entry.allowed_actions = is_pw ? std::vector<std::string>{} : actions;
      entry.baseline_value = is_pw ? std::nullopt : val_opt;
      snap.refs.emplace(ref, std::move(entry));

      if (!is_pw && val_opt.has_value()) {
        snap.tracked_values.emplace_back(el_ref, *val_opt);
      }
    }

    if (nodes_arr.size() >= protocol::kMaxObserveNodes) {
      truncated = true;
      truncated_reason = "max_nodes";
      return;
    }

    ComPtr<IUIAutomationElement> child;
    if (SUCCEEDED(walker->GetFirstChildElement(el, child.put()))) {
      while (child && !truncated) {
        walk_uia_tree(walker, child.get(), root_hwnd, depth + 1, deadline, nodes_arr, snap, used_bytes,
                      truncated, truncated_reason);
        ComPtr<IUIAutomationElement> next;
        if (FAILED(walker->GetNextSiblingElement(child.get(), next.put()))) break;
        child = std::move(next);
      }
    }
  }

  protocol::RequestRegistry& registry;
  DWORD self_pid = 0;
  WgcProbeResult wgc_probe;
  ComPtr<IUIAutomation> automation;
  GraphicalSessionMutex session_mutex;
  std::optional<BoundWindowContext> bound;
  std::optional<ActiveSnapshot> current_snapshot;
};

UIAEngine::UIAEngine(protocol::RequestRegistry& registry)
    : impl_(std::make_unique<Impl>(registry)) {}

UIAEngine::~UIAEngine() = default;

json::Object UIAEngine::handshake() const {
  auto sec = inspect_session_security(impl_->wgc_probe.supported);
  std::vector<std::string> missing = sec.missing_requirements;
  if (!impl_->automation) {
    missing.push_back("uiautomation_unavailable");
  }
  bool semantic_ready = sec.active_console && !sec.screen_locked && static_cast<bool>(impl_->automation);
  json::Array missing_arr;
  for (const auto& m : missing) missing_arr.emplace_back(m);

#if defined(_M_ARM64) || defined(__aarch64__)
  const char* arch_str = "arm64";
#else
  const char* arch_str = "x64";
#endif

  json::Object caps{
      {"semantic_read", semantic_ready},
      {"semantic_write", semantic_ready},
      {"single_window_image", false},
      {"overlay_positioning", sec.active_console && !sec.screen_locked},
      {"independent_stop_ready", true},
      {"human_input_detection", semantic_ready},
      {"missing_requirements", std::move(missing_arr)},
  };

  return json::Object{
      {"protocol_version", protocol::kProtocolVersion},
      {"platform", "win32"},
      {"arch", arch_str},
      {"session_type", sec.session_type},
      {"helper_version", protocol::kHelperVersion},
      {"pid", static_cast<int64_t>(impl_->self_pid)},
      {"signing_subject", sec.signing_subject},
      {"capabilities", std::move(caps)},
  };
}

bool UIAEngine::list_windows(json::Object& out_result, std::string& err_code, std::string& err_msg) {
  auto sec = inspect_session_security(impl_->wgc_probe.supported);
  if (!sec.active_console) {
    err_code = "session_unavailable";
    err_msg = "No active local console graphical session";
    return false;
  }
  if (sec.screen_locked) {
    err_code = "screen_locked";
    err_msg = "Workstation is locked or UAC secure desktop is active";
    return false;
  }

  struct EnumCtx {
    DWORD self_pid;
    DWORD self_session;
    HWND foreground;
    json::Array windows;
  } ctx;

  ctx.self_pid = impl_->self_pid;
  ProcessIdToSessionId(impl_->self_pid, &ctx.self_session);
  ctx.foreground = GetForegroundWindow();

  EnumWindows(
      [](HWND hwnd, LPARAM lparam) -> BOOL {
        auto* c = reinterpret_cast<EnumCtx*>(lparam);
        if (!IsWindowVisible(hwnd) || IsIconic(hwnd)) return TRUE;

        DWORD cloaked = 0;
        if (SUCCEEDED(DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) && cloaked != 0) {
          return TRUE;
        }

        RECT rect{};
        if (!GetWindowRect(hwnd, &rect) || (rect.right - rect.left) <= 1 || (rect.bottom - rect.top) <= 1) {
          return TRUE;
        }

        DWORD pid = 0;
        GetWindowThreadProcessId(hwnd, &pid);
        if (pid == 0 || pid == c->self_pid) return TRUE;

        DWORD win_session = 0xFFFFFFFF;
        if (!ProcessIdToSessionId(pid, &win_session) || win_session != c->self_session) {
          return TRUE;
        }

        if (is_process_elevated_or_high_il(pid)) {
          return TRUE;
        }

        wchar_t title_w[512]{};
        int title_len = GetWindowTextW(hwnd, title_w, static_cast<int>(std::size(title_w)));
        std::string title = title_len > 0 ? wide_to_utf8(std::wstring(title_w, title_len)) : "";
        std::string exe_lower = query_process_exe_basename(pid);
        if (is_denied_app(exe_lower, to_lower_ascii(title))) {
          return TRUE;
        }

        std::string launch_id = query_process_creation_id(pid);
        if (launch_id.empty()) return TRUE;

        char hwnd_hex[32]{};
        std::snprintf(hwnd_hex, sizeof(hwnd_hex), "%llx", static_cast<unsigned long long>(reinterpret_cast<uintptr_t>(hwnd)));
        std::string fp = "win:" + std::to_string(pid) + ":" + launch_id + ":" + hwnd_hex;
        auto bounds = rect_to_dip(hwnd, rect);

        char disambig[128]{};
        std::snprintf(disambig, sizeof(disambig), "hwnd=0x%s · (%d,%d %dx%d)", hwnd_hex,
                      static_cast<int>(bounds.x), static_cast<int>(bounds.y),
                      static_cast<int>(bounds.width), static_cast<int>(bounds.height));

        std::string app_name = exe_lower.empty() ? ("pid-" + std::to_string(pid)) : exe_lower;
        c->windows.emplace_back(json::Object{
            {"fingerprint", fp},
            {"alias", app_name + " #" + hwnd_hex},
            {"app_id", exe_lower},
            {"app_name", app_name},
            {"pid", static_cast<int64_t>(pid)},
            {"launch_id", launch_id},
            {"window_id", std::string(hwnd_hex)},
            {"window_title", title},
            {"disambiguator", std::string(disambig)},
            {"bounds_dip", bounds.to_json()},
            {"focused", hwnd == c->foreground},
            {"occluded", false},
        });
        return TRUE;
      },
      reinterpret_cast<LPARAM>(&ctx));

  out_result = json::Object{{"windows", std::move(ctx.windows)}};
  return true;
}

bool UIAEngine::bind_window(const std::string& fingerprint, const std::string& lease_id, const std::string& lock_path,
                            json::Object& out_result, std::string& err_code, std::string& err_msg) {
  auto sec = inspect_session_security(impl_->wgc_probe.supported);
  if (!sec.active_console) {
    err_code = "session_unavailable";
    err_msg = "No active console graphical session";
    return false;
  }
  if (sec.screen_locked) {
    err_code = "screen_locked";
    err_msg = "Workstation locked or UAC desktop active";
    return false;
  }
  if (!impl_->automation) {
    err_code = "uiautomation_unavailable";
    err_msg = "UI Automation COM interface unavailable";
    return false;
  }
  if (impl_->bound && impl_->bound->lease_id != lease_id) {
    err_code = "lock_busy";
    err_msg = "Another active lease is already bound";
    return false;
  }

  DWORD parsed_pid = 0;
  std::string parsed_launch;
  HWND parsed_hwnd = nullptr;
  if (!Impl::parse_win_fingerprint(fingerprint, parsed_pid, parsed_launch, parsed_hwnd)) {
    err_code = "invalid_fingerprint";
    err_msg = "Malformed Windows window fingerprint";
    return false;
  }
  if (parsed_pid == impl_->self_pid) {
    err_code = "denied_target";
    err_msg = "Cannot bind helper itself";
    return false;
  }
  if (!IsWindow(parsed_hwnd)) {
    err_code = "window_not_found";
    err_msg = "Target HWND is no longer valid";
    return false;
  }

  DWORD actual_pid = 0;
  GetWindowThreadProcessId(parsed_hwnd, &actual_pid);
  if (actual_pid != parsed_pid) {
    err_code = "target_lost";
    err_msg = "Target HWND PID mismatch";
    return false;
  }
  if (is_process_elevated_or_high_il(actual_pid)) {
    err_code = "elevated_target";
    err_msg = "Refusing elevated / high-integrity target window";
    return false;
  }

  std::string actual_launch = query_process_creation_id(actual_pid);
  if (actual_launch.empty() || actual_launch != parsed_launch) {
    err_code = "target_lost";
    err_msg = "Process creation timestamp changed (HWND/PID reuse)";
    return false;
  }

  wchar_t title_w[512]{};
  int title_len = GetWindowTextW(parsed_hwnd, title_w, static_cast<int>(std::size(title_w)));
  std::string title = title_len > 0 ? wide_to_utf8(std::wstring(title_w, title_len)) : "";
  std::string exe_lower = query_process_exe_basename(actual_pid);
  if (is_denied_app(exe_lower, to_lower_ascii(title))) {
    err_code = "denied_target";
    err_msg = "Target application is excluded by Computer Use policy";
    return false;
  }

  if (!impl_->session_mutex.acquire(lock_path, err_code, err_msg)) {
    return false;
  }

  ComPtr<IUIAutomationElement> win_el;
  if (FAILED(impl_->automation->ElementFromHandle(parsed_hwnd, win_el.put())) || !win_el) {
    impl_->session_mutex.release();
    err_code = "window_not_found";
    err_msg = "UIA ElementFromHandle failed";
    return false;
  }

  RECT rect{};
  GetWindowRect(parsed_hwnd, &rect);
  auto bounds = rect_to_dip(parsed_hwnd, rect);
  char hwnd_hex[32]{};
  std::snprintf(hwnd_hex, sizeof(hwnd_hex), "%llx", static_cast<unsigned long long>(reinterpret_cast<uintptr_t>(parsed_hwnd)));
  std::string alias = (exe_lower.empty() ? "App" : exe_lower) + " #" + hwnd_hex;

  BoundWindowContext ctx;
  ctx.lease_id = lease_id;
  ctx.fingerprint = fingerprint;
  ctx.target_alias = alias;
  ctx.app_id = exe_lower;
  ctx.app_name = exe_lower.empty() ? "Unknown" : exe_lower;
  ctx.window_title = title;
  ctx.pid = actual_pid;
  ctx.launch_id = actual_launch;
  ctx.hwnd = parsed_hwnd;
  ctx.window_element = std::move(win_el);
  impl_->bound = std::move(ctx);
  impl_->current_snapshot.reset();
  impl_->registry.reset();

  out_result = json::Object{
      {"bound", true},
      {"target_alias", alias},
      {"bounds_dip", bounds.to_json()},
      {"app_name", impl_->bound->app_name},
      {"window_title", title},
  };
  return true;
}

bool UIAEngine::observe(const std::string& lease_id, bool include_image, bool bounds_only,
                        const protocol::MonotonicDeadline& deadline, json::Object& out_result,
                        std::string& err_code, std::string& err_msg) {
  if (!impl_->bound || impl_->bound->lease_id != lease_id) {
    err_code = "invalid_lease";
    err_msg = "Lease is not bound";
    return false;
  }
  protocol::BoundsDip bounds{};
  bool frontmost = false;
  if (!impl_->verify_bound_window(bounds, frontmost, err_code, err_msg)) {
    return false;
  }

  std::string snapshot_id = generate_opaque_ref("snap");
  if (bounds_only) {
    out_result = json::Object{
        {"snapshot_id", snapshot_id},
        {"target_alive", true},
        {"frontmost", frontmost},
        {"bounds_dip", bounds.to_json()},
        {"nodes", json::Array{}},
        {"truncated", false},
    };
    return true;
  }

  ComPtr<IUIAutomationTreeWalker> walker;
  if (FAILED(impl_->automation->get_ControlViewWalker(walker.put())) || !walker) {
    err_code = "uiautomation_unavailable";
    err_msg = "Failed to obtain UIA tree walker";
    return false;
  }

  ActiveSnapshot snap;
  snap.snapshot_id = snapshot_id;
  json::Array nodes_arr;
  size_t used_text_bytes = 0;
  bool truncated = false;
  std::string truncated_reason;

  impl_->walk_uia_tree(walker.get(), impl_->bound->window_element.get(), impl_->bound->hwnd, 0, deadline,
                       nodes_arr, snap, used_text_bytes, truncated, truncated_reason);

  ComPtr<IUIAutomationElement> focused_el;
  if (SUCCEEDED(impl_->automation->GetFocusedElement(focused_el.put())) && focused_el) {
    snap.focused_runtime_id = Impl::read_runtime_id(focused_el.get());
  }
  impl_->current_snapshot = std::move(snap);

  out_result = json::Object{
      {"snapshot_id", snapshot_id},
      {"target_alive", true},
      {"frontmost", frontmost},
      {"bounds_dip", bounds.to_json()},
      {"nodes", std::move(nodes_arr)},
      {"truncated", truncated},
  };
  if (truncated && !truncated_reason.empty()) {
    out_result["truncated_reason"] = truncated_reason;
  }
  if (include_image) {
    out_result["image_omitted_reason"] =
        impl_->wgc_probe.supported ? "wgc_single_window_capture_disabled_in_v1_helper" : impl_->wgc_probe.reason;
  }
  return true;
}

json::Object UIAEngine::act(const std::string& lease_id, const std::string& request_id, const std::string& snapshot_id,
                            const std::string& ref, const std::string& action, const std::optional<std::string>& value,
                            const std::optional<std::string>& expected_value, bool prepare_only,
                            const protocol::MonotonicDeadline& deadline) {
  if (deadline.expired()) {
    return Impl::act_err("not_dispatched", "deadline_exceeded", "Request deadline expired");
  }

  if (auto pre = impl_->registry.check_pre_dispatch(request_id)) {
    return Impl::act_err("not_dispatched", pre->first, pre->second);
  }

  if (!impl_->bound || impl_->bound->lease_id != lease_id) {
    return Impl::act_err("not_dispatched", "invalid_lease", "Lease is not bound");
  }

  protocol::BoundsDip win_bounds{};
  bool frontmost = false;
  std::string err_code, err_msg;
  if (!impl_->verify_bound_window(win_bounds, frontmost, err_code, err_msg)) {
    return Impl::act_err("not_dispatched", err_code, err_msg);
  }
  if (!frontmost) {
    return Impl::act_err("not_dispatched", "window_not_frontmost", "Bound window is not foreground");
  }

  if (!impl_->current_snapshot || impl_->current_snapshot->snapshot_id != snapshot_id) {
    return Impl::act_err("not_dispatched", "stale_snapshot", "Snapshot is stale or superseded");
  }

  auto it = impl_->current_snapshot->refs.find(ref);
  if (it == impl_->current_snapshot->refs.end()) {
    return Impl::act_err("not_dispatched", "control_rebuilt", "Control reference not found in snapshot");
  }
  SnapshotNodeEntry entry = it->second;

  if (entry.canonical_role == "password_field" || Impl::is_uia_password(entry.element.get())) {
    return Impl::act_err("not_dispatched", "password_field_forbidden", "Password fields cannot be targeted");
  }

  if (action != "press" && action != "set_value") {
    return Impl::act_err("not_dispatched", "unsupported_action", "Unsupported action");
  }

  if (std::find(entry.allowed_actions.begin(), entry.allowed_actions.end(), action) == entry.allowed_actions.end()) {
    return Impl::act_err("not_dispatched", "action_not_allowed", "Control does not permit requested action");
  }

  if (action == "set_value" && !value.has_value()) {
    return Impl::act_err("not_dispatched", "missing_value", "set_value requires value string");
  }

  std::vector<int> live_rtid = Impl::read_runtime_id(entry.element.get());
  if (live_rtid.empty() || (!entry.runtime_id.empty() && live_rtid != entry.runtime_id)) {
    return Impl::act_err("not_dispatched", "control_rebuilt", "Control RuntimeId changed or no longer exists");
  }

  BOOL is_enabled = FALSE;
  if (FAILED(entry.element->get_CurrentIsEnabled(&is_enabled)) || !is_enabled) {
    return Impl::act_err("not_dispatched", "control_disabled", "Control is disabled");
  }

  CONTROLTYPEID ct = 0;
  if (FAILED(entry.element->get_CurrentControlType(&ct))) {
    return Impl::act_err("not_dispatched", "control_rebuilt", "Failed to verify live control type");
  }
  if (map_uia_role(ct, Impl::is_uia_password(entry.element.get())) != entry.canonical_role) {
    return Impl::act_err("not_dispatched", "control_rebuilt", "Control role changed before dispatch");
  }

  ComPtr<IUIAutomationValuePattern> val_pat;
  ComPtr<IUIAutomationInvokePattern> inv_pat;

  if (action == "press") {
    if (FAILED(entry.element->GetCurrentPatternAs(UIA_InvokePatternId, IID_PPV_ARGS(inv_pat.put()))) || !inv_pat) {
      return Impl::act_err("not_dispatched", "control_rebuilt", "InvokePattern unavailable");
    }
  } else {
    if (FAILED(entry.element->GetCurrentPatternAs(UIA_ValuePatternId, IID_PPV_ARGS(val_pat.put()))) || !val_pat) {
      return Impl::act_err("not_dispatched", "control_rebuilt", "ValuePattern unavailable");
    }
    BOOL read_only = TRUE;
    if (FAILED(val_pat->get_CurrentIsReadOnly(&read_only)) || read_only) {
      return Impl::act_err("not_dispatched", "control_rebuilt", "Control became read-only");
    }
    if (expected_value.has_value()) {
      BSTR cur_bstr = nullptr;
      std::string cur_val;
      if (SUCCEEDED(val_pat->get_CurrentValue(&cur_bstr)) && cur_bstr) {
        cur_val = bstr_to_utf8(cur_bstr);
        SysFreeString(cur_bstr);
      }
      if (cur_val != *expected_value) {
        return Impl::act_err("not_dispatched", "value_changed_before_dispatch", "Control value changed before dispatch");
      }
    }
  }

  protocol::BoundsDip elem_bounds{};
  protocol::PointDip action_point{};
  RECT br{};
  if (SUCCEEDED(entry.element->get_CurrentBoundingRectangle(&br))) {
    elem_bounds = rect_to_dip(impl_->bound->hwnd, br);
    action_point = {elem_bounds.x + elem_bounds.width / 2.0, elem_bounds.y + elem_bounds.height / 2.0};
  }

  if (prepare_only) {
    return json::Object{
        {"ok", true},
        {"delivery", "not_dispatched"},
        {"bounds_dip", elem_bounds.to_json()},
        {"action_point_dip", action_point.to_json()},
    };
  }

  if (deadline.expired()) {
    return Impl::act_err("not_dispatched", "deadline_exceeded", "Budget exhausted before dispatch");
  }

  if (auto gate = impl_->registry.try_enter_dispatch_point(request_id)) {
    return Impl::act_err("not_dispatched", gate->first, gate->second);
  }

  impl_->current_snapshot.reset();

  HRESULT hr = E_FAIL;
  if (action == "press") {
    hr = inv_pat->Invoke();
  } else {
    std::wstring wval = utf8_to_wide(*value);
    BSTR bstr_val = SysAllocStringLen(wval.data(), static_cast<UINT>(wval.size()));
    if (bstr_val) {
      hr = val_pat->SetValue(bstr_val);
      SysFreeString(bstr_val);
    }
  }

  if (SUCCEEDED(hr)) {
    return json::Object{
        {"ok", true},
        {"delivery", "dispatched"},
        {"bounds_dip", elem_bounds.to_json()},
        {"action_point_dip", action_point.to_json()},
    };
  }
  if (hr == UIA_E_TIMEOUT) {
    impl_->registry.mark_unknown(request_id);
    return Impl::act_err("unknown", "post_dispatch_unknown", "UIA action timed out after crossing dispatch point");
  }
  return Impl::act_err("dispatched", "os_action_failed", "UIA action returned HRESULT failure");
}

bool UIAEngine::poll_window_state(const std::string& lease_id, json::Object& out_result,
                                  std::string& err_code, std::string& err_msg) {
  if (!impl_->bound || impl_->bound->lease_id != lease_id) {
    err_code = "invalid_lease";
    err_msg = "Lease is not bound";
    return false;
  }

  auto sec = inspect_session_security(impl_->wgc_probe.supported);
  if (sec.screen_locked) {
    out_result = json::Object{
        {"alive", false},
        {"frontmost", false},
        {"bounds_dip", nullptr},
        {"screen_locked", true},
        {"user_intervened", true},
        {"intervention_reason", "screen_locked"},
    };
    return true;
  }

  protocol::BoundsDip bounds{};
  bool frontmost = false;
  std::string v_code, v_msg;
  if (!impl_->verify_bound_window(bounds, frontmost, v_code, v_msg)) {
    out_result = json::Object{
        {"alive", false},
        {"frontmost", false},
        {"bounds_dip", nullptr},
        {"screen_locked", false},
        {"user_intervened", true},
        {"intervention_reason", v_code == "elevated_target" ? "elevated_target" : "window_closed"},
    };
    return true;
  }

  if (!frontmost) {
    out_result = json::Object{
        {"alive", true},
        {"frontmost", false},
        {"bounds_dip", bounds.to_json()},
        {"screen_locked", false},
        {"user_intervened", true},
        {"intervention_reason", "focus_changed"},
    };
    return true;
  }

  if (impl_->current_snapshot) {
    for (const auto& [el, baseline] : impl_->current_snapshot->tracked_values) {
      ComPtr<IUIAutomationValuePattern> vp;
      if (SUCCEEDED(el->GetCurrentPatternAs(UIA_ValuePatternId, IID_PPV_ARGS(vp.put()))) && vp) {
        BSTR cur_b = nullptr;
        if (SUCCEEDED(vp->get_CurrentValue(&cur_b)) && cur_b) {
          std::string cur = bstr_to_utf8(cur_b);
          SysFreeString(cur_b);
          if (cur != baseline) {
            out_result = json::Object{
                {"alive", true},
                {"frontmost", true},
                {"bounds_dip", bounds.to_json()},
                {"screen_locked", false},
                {"user_intervened", true},
                {"intervention_reason", "value_modified_externally"},
            };
            return true;
          }
        }
      }
    }
  }

  out_result = json::Object{
      {"alive", true},
      {"frontmost", true},
      {"bounds_dip", bounds.to_json()},
      {"screen_locked", false},
      {"user_intervened", false},
      {"intervention_reason", ""},
  };
  return true;
}

json::Object UIAEngine::release(const std::string& lease_id) {
  if (impl_->bound && (lease_id.empty() || impl_->bound->lease_id == lease_id)) {
    impl_->bound.reset();
    impl_->current_snapshot.reset();
    impl_->registry.reset();
    impl_->session_mutex.release();
    return {{"released", true}};
  }
  if (!impl_->bound) {
    impl_->session_mutex.release();
    return {{"released", true}};
  }
  return {{"released", false}};
}

void UIAEngine::release_all() {
  impl_->release_all();
}

}  // namespace verdor::win
