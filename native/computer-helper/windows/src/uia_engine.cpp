#include <windows.h>
// WIN32_LEAN_AND_MEAN excludes the COM declarations required by UIAutomationCore.h.
#include <ole2.h>
#include <oleacc.h>
#include <UIAutomation.h>
#include <dwmapi.h>
#include <psapi.h>
#include <wincrypt.h>

#ifndef WM_MOUSEHWHEEL
#define WM_MOUSEHWHEEL 0x020E
#endif

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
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

constexpr int64_t kDoubleClickTakeoverWindowMs = 1500;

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

double window_dpi_scale_to_dip(HWND hwnd) {
  UINT dpi = hwnd ? GetDpiForWindow(hwnd) : 96;
  if (dpi == 0) dpi = 96;
  return 96.0 / static_cast<double>(dpi);
}

protocol::BoundsDip rect_to_dip(HWND hwnd, const RECT& px_rect) {
  const double scale = window_dpi_scale_to_dip(hwnd);
  return protocol::BoundsDip{
      static_cast<double>(px_rect.left) * scale,
      static_cast<double>(px_rect.top) * scale,
      static_cast<double>(px_rect.right - px_rect.left) * scale,
      static_cast<double>(px_rect.bottom - px_rect.top) * scale,
  };
}

protocol::PointDip point_px_to_dip(HWND hwnd, POINT px_pt) {
  const double scale = window_dpi_scale_to_dip(hwnd);
  return protocol::PointDip{
      static_cast<double>(px_pt.x) * scale,
      static_cast<double>(px_pt.y) * scale,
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
    case UIA_ListItemControlTypeId: return "list_item";
    case UIA_TreeItemControlTypeId: return "tree_item";
    case UIA_SplitButtonControlTypeId: return "button";
    case UIA_WindowControlTypeId: return "window";
    default: return "control";
  }
}

bool is_pressable_role(const std::string& role) {
  return role != "window" && role != "password_field";
}

bool is_window_occluded_by_higher_hwnd(HWND target_hwnd, const RECT& target_rect, DWORD self_pid) {
  const int64_t target_w = static_cast<int64_t>(target_rect.right) - target_rect.left;
  const int64_t target_h = static_cast<int64_t>(target_rect.bottom) - target_rect.top;
  if (target_w <= 1 || target_h <= 1) return true;
  const int64_t target_area = target_w * target_h;

  for (HWND prev = GetWindow(target_hwnd, GW_HWNDPREV); prev != nullptr; prev = GetWindow(prev, GW_HWNDPREV)) {
    if (!IsWindowVisible(prev) || IsIconic(prev)) continue;
    DWORD pid = 0;
    GetWindowThreadProcessId(prev, &pid);
    if (pid == self_pid) continue;

    // 跳过鼠标穿透透明覆盖层（如 Electron 光学景深光幕 WS_EX_TRANSPARENT | WS_EX_LAYERED）与工具浮窗。
    LONG_PTR ex_style = GetWindowLongPtrW(prev, GWL_EXSTYLE);
    if ((ex_style & WS_EX_TRANSPARENT) != 0) continue;

    DWORD cloaked = 0;
    if (SUCCEEDED(DwmGetWindowAttribute(prev, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) && cloaked != 0) {
      continue;
    }

    RECT r{};
    if (!GetWindowRect(prev, &r)) continue;
    RECT inter{};
    if (IntersectRect(&inter, &target_rect, &r)) {
      const int64_t iw = static_cast<int64_t>(inter.right) - inter.left;
      const int64_t ih = static_cast<int64_t>(inter.bottom) - inter.top;
      if (iw > 0 && ih > 0 && (iw * ih * 20 >= target_area)) {
        return true;
      }
    }
  }
  return false;
}

int64_t steady_now_ms() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(
             std::chrono::steady_clock::now().time_since_epoch())
      .count();
}

// ==============================
// 受控窗口内只读低级鼠标监听器（单击提醒 / 双击接管，零拦截吞没）
// ==============================

class HumanWindowClickWatcher {
 public:
  struct Snapshot {
    int hint_seq = 0;
    std::optional<protocol::PointDip> hint_point;
    bool takeover_triggered = false;
  };

  HumanWindowClickWatcher() = default;
  ~HumanWindowClickWatcher() { stop(); }

  void start(HWND hwnd, const RECT& px_rect) {
    stop();
    {
      std::lock_guard<std::mutex> lock(mu_);
      active_ = true;
      target_hwnd_ = hwnd;
      target_rect_ = px_rect;
      suppress_until_ms_ = 0;
      last_click_ms_ = 0;
      hint_seq_ = 0;
      hint_point_.reset();
      takeover_triggered_ = false;
      hook_thread_id_ = 0;
      thread_ready_ = false;
    }

    s_active_instance_.store(this, std::memory_order_release);
    hook_thread_ = std::thread([this]() { run_hook_loop(); });

    std::unique_lock<std::mutex> lock(mu_);
    ready_cv_.wait_for(lock, std::chrono::milliseconds(200), [this]() { return thread_ready_; });
  }

  void update_rect(const RECT& px_rect) {
    std::lock_guard<std::mutex> lock(mu_);
    if (active_) {
      target_rect_ = px_rect;
    }
  }

  void mark_synthetic_activity(int64_t duration_ms = 180) {
    const int64_t until = steady_now_ms() + std::max<int64_t>(20, duration_ms);
    std::lock_guard<std::mutex> lock(mu_);
    if (until > suppress_until_ms_) {
      suppress_until_ms_ = until;
    }
  }

  Snapshot snapshot() const {
    std::lock_guard<std::mutex> lock(mu_);
    return Snapshot{hint_seq_, hint_point_, takeover_triggered_};
  }

  void stop() {
    DWORD tid = 0;
    {
      std::lock_guard<std::mutex> lock(mu_);
      active_ = false;
      target_hwnd_ = nullptr;
      tid = hook_thread_id_;
    }
    HumanWindowClickWatcher* expected = this;
    s_active_instance_.compare_exchange_strong(expected, nullptr, std::memory_order_acq_rel);

    if (tid != 0) {
      PostThreadMessageW(tid, WM_QUIT, 0, 0);
    }
    if (hook_thread_.joinable()) {
      hook_thread_.join();
    }
  }

 private:
  void run_hook_loop() {
    MSG init_msg{};
    PeekMessageW(&init_msg, nullptr, WM_USER, WM_USER, PM_NOREMOVE);

    HHOOK hook = SetWindowsHookExW(WH_MOUSE_LL, &HumanWindowClickWatcher::mouse_hook_proc, nullptr, 0);
    {
      std::lock_guard<std::mutex> lock(mu_);
      hook_thread_id_ = GetCurrentThreadId();
      thread_ready_ = true;
    }
    ready_cv_.notify_all();

    if (!hook) {
      return;
    }

    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
      TranslateMessage(&msg);
      DispatchMessageW(&msg);
    }
    UnhookWindowsHookEx(hook);
  }

  static LRESULT CALLBACK mouse_hook_proc(int n_code, WPARAM w_param, LPARAM l_param) {
    if (n_code == HC_ACTION && l_param != 0) {
      if (w_param == WM_LBUTTONDOWN || w_param == WM_RBUTTONDOWN ||
          w_param == WM_LBUTTONDBLCLK || w_param == WM_RBUTTONDBLCLK) {
        if (auto* inst = s_active_instance_.load(std::memory_order_acquire)) {
          inst->on_mouse_down(w_param, reinterpret_cast<const MSLLHOOKSTRUCT*>(l_param));
        }
      }
    }
    return CallNextHookEx(nullptr, n_code, w_param, l_param);
  }

  void on_mouse_down(WPARAM w_param, const MSLLHOOKSTRUCT* info) {
    if (!info) return;
    if (static_cast<uintptr_t>(info->dwExtraInfo) == protocol::kVerdorSyntheticExtraInfo) {
      return;
    }

    const int64_t now = steady_now_ms();
    HWND hwnd = nullptr;
    RECT rect{};
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (!active_ || !target_hwnd_ || takeover_triggered_ || now < suppress_until_ms_) {
        return;
      }
      hwnd = target_hwnd_;
      rect = target_rect_;
    }

    const POINT pt = info->pt;
    if (!PtInRect(&rect, pt)) {
      return;
    }

    HWND hit = WindowFromPoint(pt);
    HWND root = hit ? GetAncestor(hit, GA_ROOT) : nullptr;
    if (root != hwnd) {
      return;
    }

    const protocol::PointDip dip_pt = point_px_to_dip(hwnd, pt);
    std::lock_guard<std::mutex> lock(mu_);
    if (!active_ || target_hwnd_ != hwnd) return;

    const bool is_native_dbl = (w_param == WM_LBUTTONDBLCLK || w_param == WM_RBUTTONDBLCLK);
    const bool within_window = (last_click_ms_ > 0 && (now - last_click_ms_) <= kDoubleClickTakeoverWindowMs);
    if (is_native_dbl || within_window) {
      takeover_triggered_ = true;
      last_click_ms_ = 0;
      hint_point_ = dip_pt;
    } else {
      last_click_ms_ = now;
      ++hint_seq_;
      hint_point_ = dip_pt;
    }
  }

  static std::atomic<HumanWindowClickWatcher*> s_active_instance_;

  mutable std::mutex mu_;
  std::condition_variable ready_cv_;
  std::thread hook_thread_;
  DWORD hook_thread_id_ = 0;
  bool thread_ready_ = false;
  bool active_ = false;
  HWND target_hwnd_ = nullptr;
  RECT target_rect_{};
  int64_t suppress_until_ms_ = 0;
  int64_t last_click_ms_ = 0;
  int hint_seq_ = 0;
  std::optional<protocol::PointDip> hint_point_;
  bool takeover_triggered_ = false;
};

std::atomic<HumanWindowClickWatcher*> HumanWindowClickWatcher::s_active_instance_{nullptr};

// ==============================
// 允许快捷键规范与解析（对齐 macOS / Daemon 白名单）
// ==============================

struct AllowedWinKeySpec {
  WORD vk = 0;
  bool ctrl = false;
  bool shift = false;
};

std::optional<AllowedWinKeySpec> resolve_allowed_key_spec(const std::string& raw_lower) {
  if (raw_lower == "enter" || raw_lower == "return") return AllowedWinKeySpec{VK_RETURN, false, false};
  if (raw_lower == "escape") return AllowedWinKeySpec{VK_ESCAPE, false, false};
  if (raw_lower == "tab") return AllowedWinKeySpec{VK_TAB, false, false};
  if (raw_lower == "backspace") return AllowedWinKeySpec{VK_BACK, false, false};
  if (raw_lower == "delete") return AllowedWinKeySpec{VK_DELETE, false, false};
  if (raw_lower == "space") return AllowedWinKeySpec{VK_SPACE, false, false};
  if (raw_lower == "up") return AllowedWinKeySpec{VK_UP, false, false};
  if (raw_lower == "down") return AllowedWinKeySpec{VK_DOWN, false, false};
  if (raw_lower == "left") return AllowedWinKeySpec{VK_LEFT, false, false};
  if (raw_lower == "right") return AllowedWinKeySpec{VK_RIGHT, false, false};
  if (raw_lower == "home") return AllowedWinKeySpec{VK_HOME, false, false};
  if (raw_lower == "end") return AllowedWinKeySpec{VK_END, false, false};
  if (raw_lower == "page_up") return AllowedWinKeySpec{VK_PRIOR, false, false};
  if (raw_lower == "page_down") return AllowedWinKeySpec{VK_NEXT, false, false};

  if (raw_lower == "ctrl+f" || raw_lower == "cmd+f") return AllowedWinKeySpec{'F', true, false};
  if (raw_lower == "ctrl+a" || raw_lower == "cmd+a") return AllowedWinKeySpec{'A', true, false};
  if (raw_lower == "ctrl+c" || raw_lower == "cmd+c") return AllowedWinKeySpec{'C', true, false};
  if (raw_lower == "ctrl+v" || raw_lower == "cmd+v") return AllowedWinKeySpec{'V', true, false};
  if (raw_lower == "ctrl+x" || raw_lower == "cmd+x") return AllowedWinKeySpec{'X', true, false};
  if (raw_lower == "ctrl+z" || raw_lower == "cmd+z") return AllowedWinKeySpec{'Z', true, false};
  if (raw_lower == "ctrl+y") return AllowedWinKeySpec{'Y', true, false};
  if (raw_lower == "cmd+shift+z") return AllowedWinKeySpec{'Z', true, true};
  if (raw_lower == "ctrl+l" || raw_lower == "cmd+l") return AllowedWinKeySpec{'L', true, false};
  if (raw_lower == "ctrl+k" || raw_lower == "cmd+k") return AllowedWinKeySpec{'K', true, false};
  if (raw_lower == "ctrl+r" || raw_lower == "cmd+r") return AllowedWinKeySpec{'R', true, false};
  if (raw_lower == "ctrl+enter" || raw_lower == "cmd+enter") return AllowedWinKeySpec{VK_RETURN, true, false};
  return std::nullopt;
}

bool has_uia_press_pattern(IUIAutomationElement* el) {
  if (!el) return false;
  ComPtr<IUIAutomationInvokePattern> ip;
  if (SUCCEEDED(el->GetCurrentPatternAs(UIA_InvokePatternId, IID_PPV_ARGS(ip.put()))) && ip) {
    return true;
  }
  ComPtr<IUIAutomationTogglePattern> tp;
  if (SUCCEEDED(el->GetCurrentPatternAs(UIA_TogglePatternId, IID_PPV_ARGS(tp.put()))) && tp) {
    return true;
  }
  ComPtr<IUIAutomationSelectionItemPattern> sp;
  if (SUCCEEDED(el->GetCurrentPatternAs(UIA_SelectionItemPatternId, IID_PPV_ARGS(sp.put()))) && sp) {
    return true;
  }
  return false;
}

HRESULT invoke_uia_press_pattern(IUIAutomationElement* el) {
  if (!el) return E_POINTER;
  ComPtr<IUIAutomationInvokePattern> ip;
  if (SUCCEEDED(el->GetCurrentPatternAs(UIA_InvokePatternId, IID_PPV_ARGS(ip.put()))) && ip) {
    return ip->Invoke();
  }
  ComPtr<IUIAutomationTogglePattern> tp;
  if (SUCCEEDED(el->GetCurrentPatternAs(UIA_TogglePatternId, IID_PPV_ARGS(tp.put()))) && tp) {
    return tp->Toggle();
  }
  ComPtr<IUIAutomationSelectionItemPattern> sp;
  if (SUCCEEDED(el->GetCurrentPatternAs(UIA_SelectionItemPatternId, IID_PPV_ARGS(sp.put()))) && sp) {
    return sp->Select();
  }
  return E_NOINTERFACE;
}

HWND resolve_deepest_child_hwnd(HWND root_hwnd, POINT screen_pt) {
  HWND cur = root_hwnd;
  for (int depth = 0; depth < 16; ++depth) {
    POINT client_pt = screen_pt;
    if (!ScreenToClient(cur, &client_pt)) break;
    HWND child = ChildWindowFromPointEx(cur, client_pt, CWP_SKIPINVISIBLE | CWP_SKIPDISABLED | CWP_SKIPTRANSPARENT);
    if (!child || child == cur) break;
    cur = child;
  }
  return cur;
}

struct SnapshotNodeEntry {
  std::string ref;
  ComPtr<IUIAutomationElement> element;
  std::vector<int> runtime_id;
  std::string canonical_role;
  std::vector<std::string> allowed_actions;
  std::optional<std::string> baseline_value;
  std::optional<RECT> px_rect;
  std::optional<protocol::BoundsDip> bounds_dip;
};

struct ActiveSnapshot {
  std::string snapshot_id;
  std::unordered_map<std::string, SnapshotNodeEntry> refs;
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

struct WindowVerifyInfo {
  RECT px_rect{};
  protocol::BoundsDip bounds_dip{};
  bool frontmost = false;
  bool minimized = false;
  bool occluded = false;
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
    click_watcher.stop();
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

  bool verify_bound_window(WindowVerifyInfo& out_info, std::string& err_code, std::string& err_msg) {
    auto sec = inspect_session_security(wgc_probe.supported);
    if (!sec.active_console) {
      err_code = "session_unavailable";
      err_msg = "Graphical session no longer active console";
      return false;
    }
    if (sec.uac_active) {
      err_code = "awaiting_elevation";
      err_msg = "Windows administrator confirmation required";
      return false;
    }
    if (sec.screen_locked) {
      err_code = "screen_locked";
      err_msg = "Screen locked";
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
    out_info.px_rect = rect;
    out_info.bounds_dip = rect_to_dip(bound->hwnd, rect);
    out_info.minimized = (IsIconic(bound->hwnd) != FALSE);
    HWND fg = GetForegroundWindow();
    out_info.frontmost = !out_info.minimized &&
                         (fg == bound->hwnd || (fg != nullptr && GetWindow(fg, GW_OWNER) == bound->hwnd));
    out_info.occluded = out_info.minimized || !IsWindowVisible(bound->hwnd) ||
                        is_window_occluded_by_higher_hwnd(bound->hwnd, rect, self_pid);
    return true;
  }

  static bool is_uia_password(IUIAutomationElement* el) {
    BOOL is_pw = FALSE;
    return el && SUCCEEDED(el->get_CurrentIsPassword(&is_pw)) && is_pw;
  }

  static std::vector<int> read_runtime_id(IUIAutomationElement* el) {
    SAFEARRAY* sa = nullptr;
    std::vector<int> out;
    if (el && SUCCEEDED(el->GetRuntimeId(&sa)) && sa) {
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

  bool element_belongs_to_bound_window(IUIAutomationElement* el) const {
    if (!el || !bound) return false;
    int pid = 0;
    if (FAILED(el->get_CurrentProcessId(&pid)) || static_cast<DWORD>(pid) != bound->pid) {
      return false;
    }
    ComPtr<IUIAutomationTreeWalker> walker;
    if (!automation || FAILED(automation->get_ControlViewWalker(walker.put())) || !walker) {
      return false;
    }
    el->AddRef();
    ComPtr<IUIAutomationElement> cur;
    *cur.put() = el;
    for (int depth = 0; depth < 24 && cur; ++depth) {
      UIA_HWND uia_hwnd = nullptr;
      if (SUCCEEDED(cur->get_CurrentNativeWindowHandle(&uia_hwnd)) && uia_hwnd != nullptr) {
        HWND h = reinterpret_cast<HWND>(uia_hwnd);
        if (h == bound->hwnd || GetAncestor(h, GA_ROOT) == bound->hwnd) {
          return true;
        }
      }
      ComPtr<IUIAutomationElement> parent;
      if (FAILED(walker->GetParentElement(cur.get(), parent.put())) || !parent) break;
      cur = std::move(parent);
    }
    return false;
  }

  const SnapshotNodeEntry* find_snapshot_entry_at_px(POINT px_pt, const ActiveSnapshot& snap,
                                                     const char* preferred_action) const {
    const SnapshotNodeEntry* best = nullptr;
    int64_t best_area = 0;
    for (const auto& [k, entry] : snap.refs) {
      (void)k;
      if (!entry.px_rect.has_value() || !PtInRect(&(*entry.px_rect), px_pt)) continue;
      if (preferred_action) {
        if (std::find(entry.allowed_actions.begin(), entry.allowed_actions.end(), preferred_action) ==
            entry.allowed_actions.end()) {
          continue;
        }
      }
      const int64_t w = static_cast<int64_t>(entry.px_rect->right) - entry.px_rect->left;
      const int64_t h = static_cast<int64_t>(entry.px_rect->bottom) - entry.px_rect->top;
      if (w <= 0 || h <= 0) continue;
      const int64_t area = w * h;
      if (!best || area < best_area) {
        best = &entry;
        best_area = area;
      }
    }
    return best;
  }

  enum class SemanticPromoteResult {
    Dispatched,
    NotHandled,
    PasswordForbidden,
  };

  SemanticPromoteResult try_semantic_uia_click_at(POINT px_pt, const ActiveSnapshot& snap) {
    std::vector<ComPtr<IUIAutomationElement>> candidates;

    if (automation) {
      ComPtr<IUIAutomationElement> hit;
      if (SUCCEEDED(automation->ElementFromPoint(px_pt, hit.put())) && hit &&
          element_belongs_to_bound_window(hit.get())) {
        if (is_uia_password(hit.get())) return SemanticPromoteResult::PasswordForbidden;
        candidates.push_back(hit);
        ComPtr<IUIAutomationTreeWalker> walker;
        if (SUCCEEDED(automation->get_ControlViewWalker(walker.put())) && walker) {
          ComPtr<IUIAutomationElement> cur = hit;
          for (int i = 0; i < 5; ++i) {
            ComPtr<IUIAutomationElement> parent;
            if (FAILED(walker->GetParentElement(cur.get(), parent.put())) || !parent) break;
            if (!element_belongs_to_bound_window(parent.get())) break;
            candidates.push_back(parent);
            cur = std::move(parent);
          }
        }
      }
    }

    if (const auto* snap_press = find_snapshot_entry_at_px(px_pt, snap, "press")) {
      if (snap_press->canonical_role == "password_field" || is_uia_password(snap_press->element.get())) {
        return SemanticPromoteResult::PasswordForbidden;
      }
      candidates.push_back(snap_press->element);
    } else if (const auto* snap_edit = find_snapshot_entry_at_px(px_pt, snap, "set_value")) {
      if (snap_edit->canonical_role == "password_field" || is_uia_password(snap_edit->element.get())) {
        return SemanticPromoteResult::PasswordForbidden;
      }
      candidates.push_back(snap_edit->element);
    }

    for (const auto& el : candidates) {
      if (!el) continue;
      if (is_uia_password(el.get())) return SemanticPromoteResult::PasswordForbidden;
      BOOL enabled = FALSE;
      if (FAILED(el->get_CurrentIsEnabled(&enabled)) || !enabled) continue;
      CONTROLTYPEID ct = 0;
      el->get_CurrentControlType(&ct);
      if (ct == UIA_WindowControlTypeId) continue;

      if (SUCCEEDED(invoke_uia_press_pattern(el.get()))) {
        return SemanticPromoteResult::Dispatched;
      }
      if (ct == UIA_EditControlTypeId || ct == UIA_DocumentControlTypeId || ct == UIA_ComboBoxControlTypeId) {
        if (SUCCEEDED(el->SetFocus())) {
          return SemanticPromoteResult::Dispatched;
        }
      }
    }
    return SemanticPromoteResult::NotHandled;
  }

  SemanticPromoteResult try_semantic_uia_type(const std::string& text, const std::optional<POINT>& px_pt,
                                              const ActiveSnapshot& snap) {
    ComPtr<IUIAutomationElement> target;
    if (px_pt.has_value()) {
      if (automation) {
        ComPtr<IUIAutomationElement> hit;
        if (SUCCEEDED(automation->ElementFromPoint(*px_pt, hit.put())) && hit &&
            element_belongs_to_bound_window(hit.get())) {
          if (is_uia_password(hit.get())) return SemanticPromoteResult::PasswordForbidden;
          target = hit;
        }
      }
      if (!target) {
        if (const auto* snap_edit = find_snapshot_entry_at_px(*px_pt, snap, "set_value")) {
          if (snap_edit->canonical_role == "password_field" || is_uia_password(snap_edit->element.get())) {
            return SemanticPromoteResult::PasswordForbidden;
          }
          target = snap_edit->element;
        }
      }
    } else if (automation) {
      ComPtr<IUIAutomationElement> focused;
      if (SUCCEEDED(automation->GetFocusedElement(focused.put())) && focused &&
          element_belongs_to_bound_window(focused.get())) {
        if (is_uia_password(focused.get())) return SemanticPromoteResult::PasswordForbidden;
        target = focused;
      }
    }

    if (!target) return SemanticPromoteResult::NotHandled;

    ComPtr<IUIAutomationTreeWalker> walker;
    if (automation) {
      automation->get_ControlViewWalker(walker.put());
    }

    ComPtr<IUIAutomationElement> cur = target;
    for (int i = 0; i < 4 && cur; ++i) {
      if (is_uia_password(cur.get())) return SemanticPromoteResult::PasswordForbidden;
      ComPtr<IUIAutomationValuePattern> vp;
      if (SUCCEEDED(cur->GetCurrentPatternAs(UIA_ValuePatternId, IID_PPV_ARGS(vp.put()))) && vp) {
        BOOL ro = TRUE;
        if (SUCCEEDED(vp->get_CurrentIsReadOnly(&ro)) && !ro) {
          BSTR cur_b = nullptr;
          std::string existing;
          if (SUCCEEDED(vp->get_CurrentValue(&cur_b)) && cur_b) {
            existing = bstr_to_utf8(cur_b);
            SysFreeString(cur_b);
          }
          std::wstring next_w = utf8_to_wide(existing.empty() ? text : (existing + text));
          BSTR bstr_val = SysAllocStringLen(next_w.data(), static_cast<UINT>(next_w.size()));
          if (bstr_val) {
            HRESULT hr = vp->SetValue(bstr_val);
            SysFreeString(bstr_val);
            if (SUCCEEDED(hr)) {
              return SemanticPromoteResult::Dispatched;
            }
          }
        }
      }
      if (!walker) break;
      ComPtr<IUIAutomationElement> parent;
      if (FAILED(walker->GetParentElement(cur.get(), parent.put())) || !parent ||
          !element_belongs_to_bound_window(parent.get())) {
        break;
      }
      cur = std::move(parent);
    }
    return SemanticPromoteResult::NotHandled;
  }

  bool is_focused_element_password() const {
    if (!automation || !bound) return false;
    ComPtr<IUIAutomationElement> focused;
    if (SUCCEEDED(automation->GetFocusedElement(focused.put())) && focused &&
        element_belongs_to_bound_window(focused.get())) {
      return is_uia_password(focused.get());
    }
    return false;
  }

  bool post_background_click(POINT screen_pt, bool right_btn, int clicks) {
    if (!bound || !IsWindow(bound->hwnd)) return false;
    HWND target = resolve_deepest_child_hwnd(bound->hwnd, screen_pt);
    POINT client_pt = screen_pt;
    if (!ScreenToClient(target, &client_pt)) return false;
    const LPARAM lp = MAKELPARAM(static_cast<short>(client_pt.x), static_cast<short>(client_pt.y));
    const UINT down_msg = right_btn ? WM_RBUTTONDOWN : WM_LBUTTONDOWN;
    const UINT up_msg = right_btn ? WM_RBUTTONUP : WM_LBUTTONUP;
    const UINT dbl_msg = right_btn ? WM_RBUTTONDBLCLK : WM_LBUTTONDBLCLK;
    const WPARAM down_wp = right_btn ? MK_RBUTTON : MK_LBUTTON;

    if (!PostMessageW(target, down_msg, down_wp, lp)) return false;
    Sleep(16);
    if (!PostMessageW(target, up_msg, 0, lp)) return false;
    if (clicks >= 2) {
      Sleep(20);
      if (!PostMessageW(target, dbl_msg, down_wp, lp)) return false;
      Sleep(16);
      if (!PostMessageW(target, up_msg, 0, lp)) return false;
    }
    return true;
  }

  bool post_foreground_click_restoring_cursor(POINT screen_pt, bool right_btn, int clicks) {
    POINT saved{};
    const bool has_saved = GetCursorPos(&saved) != FALSE;
    click_watcher.mark_synthetic_activity(180);

    SetCursorPos(screen_pt.x, screen_pt.y);
    const DWORD down_flag = right_btn ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_LEFTDOWN;
    const DWORD up_flag = right_btn ? MOUSEEVENTF_RIGHTUP : MOUSEEVENTF_LEFTUP;

    bool ok = true;
    for (int i = 0; i < std::max(1, clicks); ++i) {
      INPUT inputs[2]{};
      inputs[0].type = INPUT_MOUSE;
      inputs[0].mi.dwFlags = down_flag;
      inputs[0].mi.dwExtraInfo = protocol::kVerdorSyntheticExtraInfo;
      inputs[1].type = INPUT_MOUSE;
      inputs[1].mi.dwFlags = up_flag;
      inputs[1].mi.dwExtraInfo = protocol::kVerdorSyntheticExtraInfo;
      if (SendInput(2, inputs, sizeof(INPUT)) != 2) {
        ok = false;
        break;
      }
      if (i + 1 < clicks) {
        Sleep(22);
      }
    }

    if (has_saved) {
      SetCursorPos(saved.x, saved.y);
    }
    return ok;
  }

  bool post_background_scroll(POINT screen_pt, int dx, int dy) {
    if (!bound || !IsWindow(bound->hwnd)) return false;
    HWND target = resolve_deepest_child_hwnd(bound->hwnd, screen_pt);
    const LPARAM lp = MAKELPARAM(static_cast<short>(screen_pt.x), static_cast<short>(screen_pt.y));
    bool sent = false;
    if (dy != 0) {
      sent = PostMessageW(target, WM_MOUSEWHEEL, MAKEWPARAM(0, static_cast<short>(dy)), lp) != FALSE;
    }
    if (dx != 0) {
      sent = (PostMessageW(target, WM_MOUSEHWHEEL, MAKEWPARAM(0, static_cast<short>(dx)), lp) != FALSE) || sent;
    }
    return sent;
  }

  bool post_foreground_scroll_restoring_cursor(POINT screen_pt, int dx, int dy) {
    POINT saved{};
    const bool has_saved = GetCursorPos(&saved) != FALSE;
    click_watcher.mark_synthetic_activity(140);
    SetCursorPos(screen_pt.x, screen_pt.y);

    bool ok = true;
    if (dy != 0) {
      INPUT in{};
      in.type = INPUT_MOUSE;
      in.mi.dwFlags = MOUSEEVENTF_WHEEL;
      in.mi.mouseData = static_cast<DWORD>(static_cast<int32_t>(dy));
      in.mi.dwExtraInfo = protocol::kVerdorSyntheticExtraInfo;
      ok = (SendInput(1, &in, sizeof(INPUT)) == 1) && ok;
    }
    if (dx != 0) {
      INPUT in{};
      in.type = INPUT_MOUSE;
      in.mi.dwFlags = MOUSEEVENTF_HWHEEL;
      in.mi.mouseData = static_cast<DWORD>(static_cast<int32_t>(dx));
      in.mi.dwExtraInfo = protocol::kVerdorSyntheticExtraInfo;
      ok = (SendInput(1, &in, sizeof(INPUT)) == 1) && ok;
    }

    if (has_saved) {
      SetCursorPos(saved.x, saved.y);
    }
    return ok;
  }

  bool post_unicode_text_to_hwnd(const std::optional<POINT>& opt_pt, const std::string& text) {
    if (!bound || !IsWindow(bound->hwnd)) return false;
    HWND target = opt_pt.has_value() ? resolve_deepest_child_hwnd(bound->hwnd, *opt_pt) : bound->hwnd;
    std::wstring wide = utf8_to_wide(text);
    for (wchar_t ch : wide) {
      if (ch == L'\r') continue;
      if (ch == L'\n') {
        if (!PostMessageW(target, WM_KEYDOWN, VK_RETURN, 1)) return false;
        if (!PostMessageW(target, WM_KEYUP, VK_RETURN, (1u << 30) | (1u << 31) | 1u)) return false;
      } else {
        if (!PostMessageW(target, WM_CHAR, static_cast<WPARAM>(ch), 1)) return false;
      }
      Sleep(4);
    }
    return true;
  }

  bool post_key_spec(const AllowedWinKeySpec& spec, bool is_foreground_unoccluded) {
    if (!bound || !IsWindow(bound->hwnd)) return false;
    if (!spec.ctrl && !spec.shift) {
      if (!PostMessageW(bound->hwnd, WM_KEYDOWN, spec.vk, 1)) return false;
      Sleep(12);
      return PostMessageW(bound->hwnd, WM_KEYUP, spec.vk, (1u << 30) | (1u << 31) | 1u) != FALSE;
    }
    // 含 Ctrl/Shift 组合键：仅在目标窗口处于前台时使用带合成标记的 SendInput，后台时绝不向其他活动软件串发快捷键。
    if (!is_foreground_unoccluded) {
      return false;
    }
    std::vector<INPUT> seq;
    auto push_key = [&](WORD vk, bool up) {
      INPUT in{};
      in.type = INPUT_KEYBOARD;
      in.ki.wVk = vk;
      in.ki.dwFlags = up ? KEYEVENTF_KEYUP : 0;
      in.ki.dwExtraInfo = protocol::kVerdorSyntheticExtraInfo;
      seq.push_back(in);
    };
    if (spec.ctrl) push_key(VK_CONTROL, false);
    if (spec.shift) push_key(VK_SHIFT, false);
    push_key(spec.vk, false);
    push_key(spec.vk, true);
    if (spec.shift) push_key(VK_SHIFT, true);
    if (spec.ctrl) push_key(VK_CONTROL, true);
    return SendInput(static_cast<UINT>(seq.size()), seq.data(), sizeof(INPUT)) == static_cast<UINT>(seq.size());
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
        if (role != "static_text" && role != "window" && SUCCEEDED(vp->get_CurrentIsReadOnly(&ro)) && !ro) {
          actions.push_back("set_value");
        }
      }
      if (is_pressable_role(role) && has_uia_press_pattern(el)) {
        actions.push_back("press");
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
      std::optional<RECT> saved_px_rect;
      std::optional<protocol::BoundsDip> saved_dip;
      if (SUCCEEDED(el->get_CurrentBoundingRectangle(&br)) && (br.right - br.left) > 0 && (br.bottom - br.top) > 0) {
        saved_px_rect = br;
        saved_dip = rect_to_dip(root_hwnd, br);
        node_obj["bounds_dip"] = saved_dip->to_json();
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
      entry.px_rect = saved_px_rect;
      entry.bounds_dip = saved_dip;
      snap.refs.emplace(ref, std::move(entry));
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
  HumanWindowClickWatcher click_watcher;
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
  bool semantic_ready = sec.active_console && !sec.screen_locked && !sec.uac_active && static_cast<bool>(impl_->automation);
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
      {"overlay_positioning", sec.active_console && !sec.screen_locked && !sec.uac_active},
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
  if (sec.screen_locked || sec.uac_active) {
    err_code = sec.uac_active ? "awaiting_elevation" : "screen_locked";
    err_msg = sec.uac_active ? "Windows administrator confirmation required" : "Screen locked";
    return false;
  }

  struct EnumCtx {
    DWORD self_pid;
    DWORD self_session;
    HWND foreground;
    const std::unordered_map<DWORD, ProcessSnapshotEntry>* proc_snapshot;
    std::unordered_set<std::string> elevated_seen;
    json::Array windows;
    json::Array elevated_apps;
  } ctx;

  std::unordered_map<DWORD, ProcessSnapshotEntry> proc_snapshot;
  snapshot_system_processes(proc_snapshot);

  ctx.self_pid = impl_->self_pid;
  ProcessIdToSessionId(impl_->self_pid, &ctx.self_session);
  ctx.foreground = GetForegroundWindow();
  ctx.proc_snapshot = &proc_snapshot;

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
        if (!ProcessIdToSessionId(pid, &win_session)) {
          auto it = c->proc_snapshot->find(pid);
          if (it == c->proc_snapshot->end()) return TRUE;
          win_session = it->second.session_id;
        }
        if (win_session != c->self_session) {
          return TRUE;
        }

        if (is_process_elevated_or_high_il(pid)) {
          // Diagnostic only: never issue a fingerprint, title or handle for this window.
          std::string exe = query_process_exe_basename(pid);
          if (exe.empty()) {
            auto it = c->proc_snapshot->find(pid);
            if (it != c->proc_snapshot->end() && !it->second.image_name.empty()) {
              const auto& img = it->second.image_name;
              const size_t pos = img.find_last_of(L"\\/");
              const std::wstring base = (pos == std::wstring::npos) ? img : img.substr(pos + 1);
              exe = to_lower_ascii(wide_to_utf8(base));
            }
          }
          if (!exe.empty() && !is_denied_app(exe, "") && c->elevated_seen.insert(exe).second) {
            c->elevated_apps.emplace_back(exe);
          }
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
        bool occluded = is_window_occluded_by_higher_hwnd(hwnd, rect, c->self_pid);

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
            {"occluded", occluded},
        });
        return TRUE;
      },
      reinterpret_cast<LPARAM>(&ctx));

  out_result = json::Object{{"windows", std::move(ctx.windows)}, {"elevated_apps", std::move(ctx.elevated_apps)}};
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
  if (sec.screen_locked || sec.uac_active) {
    err_code = sec.uac_active ? "awaiting_elevation" : "screen_locked";
    err_msg = sec.uac_active ? "Windows administrator confirmation required" : "Screen locked";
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
  impl_->click_watcher.start(parsed_hwnd, rect);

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
  WindowVerifyInfo v_info{};
  if (!impl_->verify_bound_window(v_info, err_code, err_msg)) {
    return false;
  }
  impl_->click_watcher.update_rect(v_info.px_rect);

  std::string snapshot_id = generate_opaque_ref("snap");
  if (bounds_only) {
    out_result = json::Object{
        {"snapshot_id", snapshot_id},
        {"target_alive", true},
        {"frontmost", v_info.frontmost},
        {"bounds_dip", v_info.bounds_dip.to_json()},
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
  impl_->current_snapshot = std::move(snap);

  out_result = json::Object{
      {"snapshot_id", snapshot_id},
      {"target_alive", true},
      {"frontmost", v_info.frontmost},
      {"bounds_dip", v_info.bounds_dip.to_json()},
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

json::Object UIAEngine::act(const protocol::ActParams& params,
                            const protocol::MonotonicDeadline& deadline) {
  if (deadline.expired()) {
    return Impl::act_err("not_dispatched", "deadline_exceeded", "Request deadline expired");
  }

  if (auto pre = impl_->registry.check_pre_dispatch(params.request_id)) {
    return Impl::act_err("not_dispatched", pre->first, pre->second);
  }

  if (!impl_->bound || impl_->bound->lease_id != params.lease_id) {
    return Impl::act_err("not_dispatched", "invalid_lease", "Lease is not bound");
  }

  WindowVerifyInfo v_info{};
  std::string err_code, err_msg;
  if (!impl_->verify_bound_window(v_info, err_code, err_msg)) {
    return Impl::act_err("not_dispatched", err_code, err_msg);
  }
  impl_->click_watcher.update_rect(v_info.px_rect);

  if (!impl_->current_snapshot || impl_->current_snapshot->snapshot_id != params.snapshot_id) {
    return Impl::act_err("not_dispatched", "stale_snapshot", "Snapshot is stale or superseded");
  }

  // 通用单窗视觉/键盘操作：优先 UIA 后台升格 -> PostMessageW 后台定向投递 -> 仅前台无 UIA 自绘极速点击并毫秒还原鼠标。
  if (params.action == "click" || params.action == "scroll" ||
      params.action == "type" || params.action == "key") {
    auto resolve_point = [&](std::optional<POINT>& out_px, std::optional<protocol::PointDip>& out_dip) -> bool {
      if (!params.ratio_x.has_value() || !params.ratio_y.has_value()) return false;
      const double rx = *params.ratio_x;
      const double ry = *params.ratio_y;
      if (!std::isfinite(rx) || !std::isfinite(ry) || rx < 0.0 || rx > 1.0 || ry < 0.0 || ry > 1.0) {
        return false;
      }
      const int64_t pw = static_cast<int64_t>(v_info.px_rect.right) - v_info.px_rect.left;
      const int64_t ph = static_cast<int64_t>(v_info.px_rect.bottom) - v_info.px_rect.top;
      if (pw <= 1 || ph <= 1) return false;
      const double crx = std::min(std::max(rx, 0.005), 0.995);
      const double cry = std::min(std::max(ry, 0.005), 0.995);
      POINT px{
          static_cast<LONG>(v_info.px_rect.left + std::llround(crx * static_cast<double>(pw))),
          static_cast<LONG>(v_info.px_rect.top + std::llround(cry * static_cast<double>(ph))),
      };
      out_px = px;
      out_dip = protocol::PointDip{
          v_info.bounds_dip.x + crx * v_info.bounds_dip.width,
          v_info.bounds_dip.y + cry * v_info.bounds_dip.height,
      };
      return true;
    };

    std::optional<POINT> px_pt;
    std::optional<protocol::PointDip> dip_pt;
    std::optional<AllowedWinKeySpec> key_spec;
    bool right_btn = false;
    int clicks = 1;
    int dx = 0;
    int dy = 0;

    if (params.action == "click") {
      if (!resolve_point(px_pt, dip_pt)) {
        return Impl::act_err("not_dispatched", "invalid_argument", "click requires valid ratio_x and ratio_y in [0, 1]");
      }
      const std::string btn = to_lower_ascii(params.button.value_or("left"));
      if (btn != "left" && btn != "right") {
        return Impl::act_err("not_dispatched", "invalid_argument", "button must be left or right");
      }
      right_btn = (btn == "right");
      clicks = params.clicks.value_or(1);
      if (clicks < 1 || clicks > 2) {
        return Impl::act_err("not_dispatched", "invalid_argument", "clicks must be 1 or 2");
      }
    } else if (params.action == "scroll") {
      if (!resolve_point(px_pt, dip_pt)) {
        return Impl::act_err("not_dispatched", "invalid_argument", "scroll requires valid ratio_x and ratio_y in [0, 1]");
      }
      dx = params.delta_x.value_or(0);
      dy = params.delta_y.value_or(0);
      if ((dx == 0 && dy == 0) || std::abs(dx) > 2000 || std::abs(dy) > 2000) {
        return Impl::act_err("not_dispatched", "invalid_argument", "scroll requires non-zero delta within [-2000, 2000]");
      }
    } else if (params.action == "type") {
      if (!params.value.has_value() || params.value->empty() || params.value->size() > 6000) {
        return Impl::act_err("not_dispatched", "invalid_argument", "type requires non-empty value");
      }
      if (params.ratio_x.has_value() || params.ratio_y.has_value()) {
        if (!resolve_point(px_pt, dip_pt)) {
          return Impl::act_err("not_dispatched", "invalid_argument", "type optional ratio_x/ratio_y must both be in [0, 1]");
        }
      } else if (impl_->is_focused_element_password()) {
        return Impl::act_err("not_dispatched", "password_field_forbidden", "Password fields cannot be targeted");
      }
    } else if (params.action == "key") {
      std::string k = to_lower_ascii(params.key.value_or(""));
      key_spec = resolve_allowed_key_spec(k);
      if (!key_spec.has_value()) {
        return Impl::act_err("not_dispatched", "invalid_argument", "Unsupported or forbidden key shortcut");
      }
      if (impl_->is_focused_element_password()) {
        return Impl::act_err("not_dispatched", "password_field_forbidden", "Password fields cannot be targeted");
      }
    }

    if (params.prepare_only) {
      return json::Object{
          {"ok", true},
          {"delivery", "not_dispatched"},
          {"bounds_dip", v_info.bounds_dip.to_json()},
          {"action_point_dip", dip_pt ? dip_pt->to_json() : json::Value(nullptr)},
      };
    }

    if (deadline.expired()) {
      return Impl::act_err("not_dispatched", "deadline_exceeded", "Budget exhausted before dispatch");
    }
    if (auto gate = impl_->registry.try_enter_dispatch_point(params.request_id)) {
      return Impl::act_err("not_dispatched", gate->first, gate->second);
    }

    ActiveSnapshot consumed_snap = std::move(*impl_->current_snapshot);
    impl_->current_snapshot.reset();

    const bool is_fg_unoccluded = v_info.frontmost && !v_info.occluded && !v_info.minimized;
    bool ok = false;

    if (params.action == "click" && px_pt.has_value()) {
      if (!right_btn && clicks == 1) {
        auto uia_res = impl_->try_semantic_uia_click_at(*px_pt, consumed_snap);
        if (uia_res == Impl::SemanticPromoteResult::PasswordForbidden) {
          return Impl::act_err("not_dispatched", "password_field_forbidden", "Password fields cannot be targeted");
        }
        if (uia_res == Impl::SemanticPromoteResult::Dispatched) {
          ok = true;
        }
      }
      if (!ok) {
        ok = is_fg_unoccluded ? impl_->post_foreground_click_restoring_cursor(*px_pt, right_btn, clicks)
                              : impl_->post_background_click(*px_pt, right_btn, clicks);
      }
    } else if (params.action == "scroll" && px_pt.has_value()) {
      ok = is_fg_unoccluded ? impl_->post_foreground_scroll_restoring_cursor(*px_pt, dx, dy)
                            : impl_->post_background_scroll(*px_pt, dx, dy);
    } else if (params.action == "type" && params.value.has_value()) {
      auto uia_res = impl_->try_semantic_uia_type(*params.value, px_pt, consumed_snap);
      if (uia_res == Impl::SemanticPromoteResult::PasswordForbidden) {
        return Impl::act_err("not_dispatched", "password_field_forbidden", "Password fields cannot be targeted");
      }
      if (uia_res == Impl::SemanticPromoteResult::Dispatched) {
        ok = true;
      } else {
        if (px_pt.has_value()) {
          if (is_fg_unoccluded) {
            impl_->post_foreground_click_restoring_cursor(*px_pt, false, 1);
          } else {
            impl_->post_background_click(*px_pt, false, 1);
          }
          Sleep(30);
          if (impl_->is_focused_element_password()) {
            return Impl::act_err("dispatched", "password_field_forbidden", "Focused element after click is a password field");
          }
        }
        ok = impl_->post_unicode_text_to_hwnd(px_pt, *params.value);
      }
    } else if (params.action == "key" && key_spec.has_value()) {
      ok = impl_->post_key_spec(*key_spec, is_fg_unoccluded);
    }

    if (ok) {
      return json::Object{
          {"ok", true},
          {"delivery", "dispatched"},
          {"bounds_dip", v_info.bounds_dip.to_json()},
          {"action_point_dip", dip_pt ? dip_pt->to_json() : json::Value(nullptr)},
      };
    }
    return Impl::act_err("dispatched", "os_action_failed", "Failed to dispatch Windows input action");
  }

  // 语义 UIA 操作（press / set_value）：天然后台直达，不强求窗口处于前台，零鼠标与焦点干扰。
  auto it = impl_->current_snapshot->refs.find(params.ref);
  if (it == impl_->current_snapshot->refs.end()) {
    return Impl::act_err("not_dispatched", "control_rebuilt", "Control reference not found in snapshot");
  }
  SnapshotNodeEntry entry = it->second;

  if (entry.canonical_role == "password_field" || Impl::is_uia_password(entry.element.get())) {
    return Impl::act_err("not_dispatched", "password_field_forbidden", "Password fields cannot be targeted");
  }

  if (params.action != "press" && params.action != "set_value") {
    return Impl::act_err("not_dispatched", "unsupported_action", "Unsupported action");
  }

  if (std::find(entry.allowed_actions.begin(), entry.allowed_actions.end(), params.action) ==
      entry.allowed_actions.end()) {
    return Impl::act_err("not_dispatched", "action_not_allowed", "Control does not permit requested action");
  }

  if (params.action == "set_value" && !params.value.has_value()) {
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
  if (params.action == "press") {
    if (!has_uia_press_pattern(entry.element.get())) {
      return Impl::act_err("not_dispatched", "control_rebuilt", "Invoke/Toggle/Select pattern unavailable");
    }
  } else {
    if (FAILED(entry.element->GetCurrentPatternAs(UIA_ValuePatternId, IID_PPV_ARGS(val_pat.put()))) || !val_pat) {
      return Impl::act_err("not_dispatched", "control_rebuilt", "ValuePattern unavailable");
    }
    BOOL read_only = TRUE;
    if (FAILED(val_pat->get_CurrentIsReadOnly(&read_only)) || read_only) {
      return Impl::act_err("not_dispatched", "control_rebuilt", "Control became read-only");
    }
    if (params.expected_value.has_value()) {
      BSTR cur_bstr = nullptr;
      std::string cur_val;
      if (SUCCEEDED(val_pat->get_CurrentValue(&cur_bstr)) && cur_bstr) {
        cur_val = bstr_to_utf8(cur_bstr);
        SysFreeString(cur_bstr);
      }
      if (cur_val != *params.expected_value) {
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

  if (params.prepare_only) {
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

  if (auto gate = impl_->registry.try_enter_dispatch_point(params.request_id)) {
    return Impl::act_err("not_dispatched", gate->first, gate->second);
  }

  impl_->current_snapshot.reset();

  HRESULT hr = E_FAIL;
  if (params.action == "press") {
    hr = invoke_uia_press_pattern(entry.element.get());
  } else {
    std::wstring wval = utf8_to_wide(*params.value);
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
  char hex[16]{};
  std::snprintf(hex, sizeof(hex), "0x%08lX", static_cast<unsigned long>(hr));
  std::string diagnostic = std::string("UIA action failed, HRESULT=") + hex;
  if (hr == static_cast<HRESULT>(UIA_E_TIMEOUT)) {
    impl_->registry.mark_unknown(params.request_id);
    return Impl::act_err("unknown", "post_dispatch_unknown", diagnostic);
  }
  if (ct == UIA_ListItemControlTypeId && impl_->bound->app_name == "explorer.exe") {
    auto is_desktop_syslistview = [&]() -> bool {
      wchar_t root_cls[64]{};
      if (GetClassNameW(impl_->bound->hwnd, root_cls, static_cast<int>(std::size(root_cls))) > 0 &&
          (_wcsicmp(root_cls, L"Progman") == 0 || _wcsicmp(root_cls, L"WorkerW") == 0)) {
        return true;
      }
      auto matches_syslistview = [](IUIAutomationElement* target) -> bool {
        if (!target) return false;
        BSTR cls_b = nullptr;
        bool matched = false;
        if (SUCCEEDED(target->get_CurrentClassName(&cls_b)) && cls_b) {
          matched = (_wcsicmp(cls_b, L"SysListView32") == 0);
          SysFreeString(cls_b);
        }
        return matched;
      };
      if (matches_syslistview(entry.element.get())) return true;
      ComPtr<IUIAutomationTreeWalker> walker;
      if (impl_->automation && SUCCEEDED(impl_->automation->get_ControlViewWalker(walker.put())) && walker) {
        ComPtr<IUIAutomationElement> parent;
        if (SUCCEEDED(walker->GetParentElement(entry.element.get(), parent.put())) && parent &&
            matches_syslistview(parent.get())) {
          return true;
        }
      }
      return false;
    };
    if (is_desktop_syslistview()) {
      diagnostic += "; Explorer SysListView32: verify the icon is unchanged, then use click(clicks: 2) at its coordinates";
    }
  }
  return Impl::act_err("not_dispatched", "os_action_failed", diagnostic);
}

bool UIAEngine::poll_window_state(const std::string& lease_id, json::Object& out_result,
                                  std::string& err_code, std::string& err_msg) {
  if (!impl_->bound || impl_->bound->lease_id != lease_id) {
    err_code = "invalid_lease";
    err_msg = "Lease is not bound";
    return false;
  }

  auto sec = inspect_session_security(impl_->wgc_probe.supported);
  auto report_uac = [&]() {
    out_result = json::Object{{"alive", false}, {"screen_locked", false}, {"uac_active", true},
                              {"user_intervened", false}, {"intervention_reason", "uac_elevation_prompt"},
                              {"occluded", true}};
    return true;
  };
  auto report_screen_locked = [&]() {
    out_result = json::Object{
        {"alive", false},
        {"frontmost", false},
        {"bounds_dip", nullptr},
        {"screen_locked", true},
        {"user_intervened", true},
        {"intervention_reason", "screen_locked"},
        {"is_minimized", false},
        {"occluded", true},
        {"human_click_hint_seq", 0},
        {"human_click_point_dip", nullptr},
    };
    return true;
  };
  if (sec.uac_active) return report_uac();
  if (sec.screen_locked) return report_screen_locked();

  WindowVerifyInfo v_info{};
  std::string v_code, v_msg;
  if (!impl_->verify_bound_window(v_info, v_code, v_msg)) {
    if (v_code == "awaiting_elevation") return report_uac();
    if (v_code == "screen_locked") return report_screen_locked();
    out_result = json::Object{
        {"alive", false},
        {"frontmost", false},
        {"bounds_dip", nullptr},
        {"screen_locked", false},
        {"user_intervened", true},
        {"intervention_reason", v_code == "elevated_target" ? "elevated_target" : "window_closed"},
        {"is_minimized", false},
        {"occluded", true},
        {"human_click_hint_seq", 0},
        {"human_click_point_dip", nullptr},
    };
    return true;
  }

  impl_->click_watcher.update_rect(v_info.px_rect);
  const auto click_snap = impl_->click_watcher.snapshot();
  const json::Value hint_pt_val = click_snap.hint_point ? click_snap.hint_point->to_json() : json::Value(nullptr);

  if (click_snap.takeover_triggered) {
    out_result = json::Object{
        {"alive", true},
        {"frontmost", v_info.frontmost},
        {"bounds_dip", v_info.bounds_dip.to_json()},
        {"screen_locked", false},
        {"user_intervened", true},
        {"intervention_reason", "human_double_click_takeover"},
        {"is_minimized", v_info.minimized},
        {"occluded", v_info.occluded},
        {"human_click_hint_seq", click_snap.hint_seq},
        {"human_click_point_dip", hint_pt_val},
    };
    return true;
  }

  // 切走焦点或窗口动态刷新不再误杀暂停，如实回传前台、最小化、遮挡状态与单击提醒序号。
  out_result = json::Object{
      {"alive", true},
      {"frontmost", v_info.frontmost},
      {"bounds_dip", v_info.bounds_dip.to_json()},
      {"screen_locked", false},
      {"user_intervened", false},
      {"intervention_reason", ""},
      {"is_minimized", v_info.minimized},
      {"occluded", v_info.occluded},
      {"human_click_hint_seq", click_snap.hint_seq},
      {"human_click_point_dip", hint_pt_val},
  };
  return true;
}

json::Object UIAEngine::release(const std::string& lease_id) {
  if (impl_->bound && (lease_id.empty() || impl_->bound->lease_id == lease_id)) {
    impl_->click_watcher.stop();
    impl_->bound.reset();
    impl_->current_snapshot.reset();
    impl_->registry.reset();
    impl_->session_mutex.release();
    return {{"released", true}};
  }
  if (!impl_->bound) {
    impl_->click_watcher.stop();
    impl_->session_mutex.release();
    return {{"released", true}};
  }
  return {{"released", false}};
}

void UIAEngine::release_all() {
  impl_->release_all();
}

}  // namespace verdor::win
