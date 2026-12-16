#include "atspi_engine.hpp"

#include <atspi/atspi.h>
#include <fcntl.h>
#include <gio/gio.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <memory>
#include <mutex>
#include <sstream>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "session_probe.hpp"

namespace verdor::linux_helper {

namespace {

constexpr int64_t kDoubleClickTakeoverWindowMs = 1500;
constexpr const char* kAtspiMouseButtonMatchRule =
    "type='signal',interface='org.a11y.atspi.Event.Mouse',member='Button'";

template <typename T>
class GObjPtr {
 public:
  GObjPtr() = default;
  explicit GObjPtr(T* raw) : ptr_(raw) {}
  ~GObjPtr() { reset(); }

  GObjPtr(const GObjPtr& other) : ptr_(other.ptr_) {
    if (ptr_) g_object_ref(ptr_);
  }
  GObjPtr& operator=(const GObjPtr& other) {
    if (this != &other) {
      reset();
      ptr_ = other.ptr_;
      if (ptr_) g_object_ref(ptr_);
    }
    return *this;
  }
  GObjPtr(GObjPtr&& other) noexcept : ptr_(other.ptr_) { other.ptr_ = nullptr; }
  GObjPtr& operator=(GObjPtr&& other) noexcept {
    if (this != &other) {
      reset();
      ptr_ = other.ptr_;
      other.ptr_ = nullptr;
    }
    return *this;
  }

  static GObjPtr retain(T* raw) {
    if (raw) g_object_ref(raw);
    return GObjPtr(raw);
  }

  void reset(T* next = nullptr) {
    if (ptr_) {
      g_object_unref(ptr_);
    }
    ptr_ = next;
  }

  T* get() const { return ptr_; }
  explicit operator bool() const { return ptr_ != nullptr; }

 private:
  T* ptr_ = nullptr;
};

int64_t steady_now_ms() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(
             std::chrono::steady_clock::now().time_since_epoch())
      .count();
}

std::string to_lower(std::string s) {
  std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) {
    return static_cast<char>(std::tolower(c));
  });
  return s;
}

std::string generate_opaque_ref(const char* prefix) {
  std::array<uint8_t, 8> bytes{};
  int fd = open("/dev/urandom", O_RDONLY | O_CLOEXEC);
  if (fd >= 0) {
    ssize_t n = read(fd, bytes.data(), bytes.size());
    close(fd);
    (void)n;
  }
  char hex[17]{};
  for (size_t i = 0; i < bytes.size(); ++i) {
    std::snprintf(hex + i * 2, 3, "%02x", bytes[i]);
  }
  return std::string(prefix) + "_" + hex;
}

// Parse /proc/<pid>/stat field 22 (starttime) after the last ')'
std::string read_proc_starttime(pid_t pid) {
  std::ifstream ifs("/proc/" + std::to_string(pid) + "/stat");
  if (!ifs.is_open()) return "";
  std::string line;
  std::getline(ifs, line);
  size_t rparen = line.rfind(')');
  if (rparen == std::string::npos || rparen + 2 >= line.size()) return "";
  std::istringstream iss(line.substr(rparen + 2));
  std::string tok;
  // Field 3 (state) is token 0 after ')', so field 22 (starttime) is token 19
  for (int i = 0; i <= 19; ++i) {
    if (!(iss >> tok)) return "";
  }
  return tok;
}

std::string read_proc_comm(pid_t pid) {
  std::ifstream ifs("/proc/" + std::to_string(pid) + "/comm");
  if (!ifs.is_open()) return "";
  std::string comm;
  std::getline(ifs, comm);
  return to_lower(comm);
}

bool is_denied_linux_app(const std::string& app_name, const std::string& proc_comm) {
  static const std::unordered_set<std::string> kDenied = {
      // Browsers
      "firefox",
      "firefox-esr",
      "google-chrome",
      "chrome",
      "chromium",
      "chromium-browser",
      "brave-browser",
      "brave",
      "microsoft-edge",
      "msedge",
      "opera",
      "vivaldi",
      "arc",
      "zen-browser",
      // Verdor itself
      "verdor",
      "verdor-desktop",
      "verdor-computer-helper",
      // Terminals
      "gnome-terminal",
      "gnome-terminal-server",
      "kgx",
      "konsole",
      "alacritty",
      "kitty",
      "wezterm",
      "wezterm-gui",
      "xterm",
      "tilix",
      "terminator",
      "ghostty",
      "warp-terminal",
      // System Settings & Password Managers
      "gnome-control-center",
      "systemsettings",
      "xfce4-settings-manager",
      "1password",
      "bitwarden",
      "keepassxc",
      "lastpass",
      "dashlane",
      "seahorse",
      "polkit-gnome-authentication-agent-1",
  };

  std::string an = to_lower(app_name);
  if (kDenied.count(an) > 0 || kDenied.count(proc_comm) > 0) return true;
  if (an.find("chrome") != std::string::npos || an.find("firefox") != std::string::npos ||
      an.find("terminal") != std::string::npos || an == "verdor") {
    return true;
  }
  return false;
}

bool is_allowed_key_shortcut(const std::string& raw_lower) {
  static const std::unordered_set<std::string> kAllowed = {
      "enter",      "return",    "escape",   "tab",       "backspace", "delete",
      "space",      "up",        "down",     "left",      "right",     "home",
      "end",        "page_up",   "page_down", "ctrl+f",   "cmd+f",     "ctrl+a",
      "cmd+a",      "ctrl+c",    "cmd+c",    "ctrl+v",    "cmd+v",     "ctrl+x",
      "cmd+x",      "ctrl+z",    "cmd+z",    "ctrl+y",    "cmd+shift+z",
      "ctrl+l",     "cmd+l",     "ctrl+k",   "cmd+k",     "ctrl+r",    "cmd+r",
      "ctrl+enter", "cmd+enter",
  };
  return kAllowed.count(raw_lower) > 0;
}

std::string safe_atspi_string(gchar* raw) {
  if (!raw) return "";
  std::string out(raw);
  g_free(raw);
  return out;
}

bool has_atspi_state(AtspiAccessible* obj, AtspiStateType st) {
  if (!obj) return false;
  AtspiStateSet* ss = atspi_accessible_get_state_set(obj);
  if (!ss) return false;
  bool res = atspi_state_set_contains(ss, st) == TRUE;
  g_object_unref(ss);
  return res;
}

std::string get_dbus_unique_name(AtspiAccessible* obj) {
  if (!obj) return "";
  AtspiObject* aobj = ATSPI_OBJECT(obj);
  if (aobj && aobj->app && aobj->app->bus_name) {
    return std::string(aobj->app->bus_name);
  }
  GError* err = nullptr;
  AtspiAccessible* app = atspi_accessible_get_application(obj, &err);
  if (err) g_error_free(err);
  std::string bus_name;
  if (app) {
    AtspiObject* app_obj = ATSPI_OBJECT(app);
    if (app_obj && app_obj->app && app_obj->app->bus_name) {
      bus_name = app_obj->app->bus_name;
    }
    g_object_unref(app);
  }
  return bus_name;
}

std::string get_atspi_object_path(AtspiAccessible* obj) {
  if (!obj) return "";
  AtspiObject* aobj = ATSPI_OBJECT(obj);
  return (aobj && aobj->path) ? std::string(aobj->path) : "";
}

std::optional<protocol::BoundsDip> read_atspi_bounds(AtspiAccessible* obj, bool wayland) {
  if (wayland || !obj) {
    return std::nullopt;
  }
  GError* err = nullptr;
  AtspiComponent* comp = atspi_accessible_get_component_iface(obj);
  if (!comp) return std::nullopt;
  AtspiRect* rect = atspi_component_get_extents(comp, ATSPI_COORD_TYPE_SCREEN, &err);
  if (err) g_error_free(err);
  g_object_unref(comp);
  if (!rect) return std::nullopt;
  protocol::BoundsDip b{
      static_cast<double>(rect->x),
      static_cast<double>(rect->y),
      static_cast<double>(rect->width),
      static_cast<double>(rect->height),
  };
  g_free(rect);
  if (b.width <= 0 || b.height <= 0) return std::nullopt;
  return b;
}

bool bounds_contains_point(const protocol::BoundsDip& b, double x, double y) {
  return x >= b.x && x <= (b.x + b.width) && y >= b.y && y <= (b.y + b.height);
}

double bounds_intersection_area(const protocol::BoundsDip& a, const protocol::BoundsDip& b) {
  const double left = std::max(a.x, b.x);
  const double top = std::max(a.y, b.y);
  const double right = std::min(a.x + a.width, b.x + b.width);
  const double bottom = std::min(a.y + a.height, b.y + b.height);
  if (right <= left || bottom <= top) return 0.0;
  return (right - left) * (bottom - top);
}

std::string map_atspi_role(AtspiRole role) {
  switch (role) {
    case ATSPI_ROLE_PASSWORD_TEXT: return "password_field";
    case ATSPI_ROLE_PUSH_BUTTON:
    case ATSPI_ROLE_TOGGLE_BUTTON: return "button";
    case ATSPI_ROLE_TEXT:
    case ATSPI_ROLE_ENTRY: return "text_field";
    case ATSPI_ROLE_CHECK_BOX: return "checkbox";
    case ATSPI_ROLE_RADIO_BUTTON: return "radio";
    case ATSPI_ROLE_MENU_ITEM:
    case ATSPI_ROLE_CHECK_MENU_ITEM:
    case ATSPI_ROLE_RADIO_MENU_ITEM: return "menu_item";
    case ATSPI_ROLE_LINK: return "link";
    case ATSPI_ROLE_LABEL: return "static_text";
    case ATSPI_ROLE_COMBO_BOX: return "combo_box";
    case ATSPI_ROLE_PAGE_TAB: return "tab";
    case ATSPI_ROLE_LIST_ITEM: return "list_item";
    case ATSPI_ROLE_TABLE_CELL:
    case ATSPI_ROLE_TREE_ITEM: return "tree_item";
    case ATSPI_ROLE_SCROLL_BAR: return "scroll_bar";
    case ATSPI_ROLE_FRAME:
    case ATSPI_ROLE_DIALOG:
    case ATSPI_ROLE_WINDOW: return "window";
    default: return "control";
  }
}

bool is_allowlisted_press_action_name(const std::string& name) {
  std::string l = to_lower(name);
  return l == "click" || l == "press" || l == "activate" || l == "jump" ||
         l == "toggle" || l == "select" || l == "open";
}

bool is_context_menu_action_name(const std::string& name) {
  std::string l = to_lower(name);
  return l == "menu" || l == "popup" || l == "context" || l == "show-menu";
}

bool is_pressable_role(const std::string& role) {
  return role != "window" && role != "password_field";
}

gint find_matching_atspi_action_index(AtspiAction* act_if, bool context_menu) {
  if (!act_if) return -1;
  GError* err = nullptr;
  gint n = atspi_action_get_n_actions(act_if, &err);
  if (err) {
    g_error_free(err);
    err = nullptr;
  }
  for (gint i = 0; i < n; ++i) {
    std::string aname = safe_atspi_string(atspi_action_get_action_name(act_if, i, &err));
    if (err) {
      g_error_free(err);
      err = nullptr;
    }
    if (context_menu ? is_context_menu_action_name(aname) : is_allowlisted_press_action_name(aname)) {
      return i;
    }
  }
  return -1;
}

std::string query_a11y_bus_address() {
  const char* env_addr = std::getenv("AT_SPI_BUS_ADDRESS");
  if (env_addr && *env_addr) {
    return std::string(env_addr);
  }
  GError* err = nullptr;
  GDBusConnection* sess_bus = g_bus_get_sync(G_BUS_TYPE_SESSION, nullptr, &err);
  if (!sess_bus) {
    if (err) g_error_free(err);
    return "";
  }
  GVariant* ret = g_dbus_connection_call_sync(
      sess_bus,
      "org.a11y.Bus",
      "/org/a11y/bus",
      "org.a11y.Bus",
      "GetAddress",
      nullptr,
      G_VARIANT_TYPE("(s)"),
      G_DBUS_CALL_FLAGS_NONE,
      800,
      nullptr,
      &err);
  std::string out;
  if (ret) {
    const gchar* addr = nullptr;
    g_variant_get(ret, "(&s)", &addr);
    if (addr && *addr) {
      out = addr;
    }
    g_variant_unref(ret);
  } else if (err) {
    g_error_free(err);
  }
  g_object_unref(sess_bus);
  return out;
}

// ==============================
// 受控窗口内只读 AT-SPI 鼠标事件监听器（独立 GDBus 连接，零 libxdo / 零抢占）
// ==============================

class HumanWindowClickWatcher {
 public:
  struct Snapshot {
    int hint_seq = 0;
    std::optional<protocol::PointDip> hint_point;
    bool takeover_triggered = false;
  };

  HumanWindowClickWatcher() : shared_(std::make_shared<SharedState>()) {}
  ~HumanWindowClickWatcher() { stop(); }

  void start(const std::optional<protocol::BoundsDip>& bounds, bool unoccluded) {
    stop();
    if (!bounds.has_value()) {
      // Wayland 无全局屏幕坐标时优雅降级（保留顶栏/DockedRim 手动接管能力）。
      return;
    }

    const std::string addr = query_a11y_bus_address();
    if (addr.empty()) {
      return;
    }

    GError* err = nullptr;
    GDBusConnection* conn = g_dbus_connection_new_for_address_sync(
        addr.c_str(),
        static_cast<GDBusConnectionFlags>(G_DBUS_CONNECTION_FLAGS_AUTHENTICATION_CLIENT |
                                          G_DBUS_CONNECTION_FLAGS_MESSAGE_BUS_CONNECTION),
        nullptr,
        nullptr,
        &err);
    if (!conn) {
      if (err) g_error_free(err);
      return;
    }

    {
      std::lock_guard<std::mutex> lock(shared_->mu);
      shared_->active = true;
      shared_->bounds = bounds;
      shared_->unoccluded = unoccluded;
      shared_->suppress_until_ms = 0;
      shared_->last_click_ms = 0;
      shared_->hint_seq = 0;
      shared_->hint_point.reset();
      shared_->takeover_triggered = false;
    }

    auto* holder = new std::shared_ptr<SharedState>(shared_);
    guint fid = g_dbus_connection_add_filter(
        conn,
        &HumanWindowClickWatcher::on_dbus_message,
        holder,
        +[](gpointer p) { delete static_cast<std::shared_ptr<SharedState>*>(p); });

    GVariant* match_ret = g_dbus_connection_call_sync(
        conn,
        "org.freedesktop.DBus",
        "/org/freedesktop/DBus",
        "org.freedesktop.DBus",
        "AddMatch",
        g_variant_new("(s)", kAtspiMouseButtonMatchRule),
        nullptr,
        G_DBUS_CALL_FLAGS_NONE,
        800,
        nullptr,
        &err);
    if (match_ret) {
      g_variant_unref(match_ret);
    } else if (err) {
      g_error_free(err);
      err = nullptr;
    }

    bool registered = false;
    {
      GVariantBuilder empty_props;
      g_variant_builder_init(&empty_props, G_VARIANT_TYPE("as"));
      GVariant* reg_ret = g_dbus_connection_call_sync(
          conn,
          "org.a11y.atspi.Registry",
          "/org/a11y/atspi/registry",
          "org.a11y.atspi.Registry",
          "RegisterEvent",
          g_variant_new("(sass)", "mouse:button", &empty_props, ""),
          nullptr,
          G_DBUS_CALL_FLAGS_NONE,
          800,
          nullptr,
          &err);
      if (reg_ret) {
        registered = true;
        g_variant_unref(reg_ret);
      } else if (err) {
        g_error_free(err);
        err = nullptr;
      }
    }
    if (!registered) {
      GVariantBuilder empty_props;
      g_variant_builder_init(&empty_props, G_VARIANT_TYPE("as"));
      GVariant* reg_ret = g_dbus_connection_call_sync(
          conn,
          "org.a11y.atspi.Registry",
          "/org/a11y/atspi/registry",
          "org.a11y.atspi.Registry",
          "RegisterEvent",
          g_variant_new("(sas)", "mouse:button", &empty_props),
          nullptr,
          G_DBUS_CALL_FLAGS_NONE,
          800,
          nullptr,
          &err);
      if (reg_ret) {
        registered = true;
        g_variant_unref(reg_ret);
      } else if (err) {
        g_error_free(err);
        err = nullptr;
      }
    }
    if (!registered) {
      GVariant* reg_ret = g_dbus_connection_call_sync(
          conn,
          "org.a11y.atspi.Registry",
          "/org/a11y/atspi/registry",
          "org.a11y.atspi.Registry",
          "RegisterEvent",
          g_variant_new("(s)", "mouse:button"),
          nullptr,
          G_DBUS_CALL_FLAGS_NONE,
          800,
          nullptr,
          &err);
      if (reg_ret) {
        registered = true;
        g_variant_unref(reg_ret);
      } else if (err) {
        g_error_free(err);
        err = nullptr;
      }
    }

    conn_ = conn;
    filter_id_ = fid;
    registered_event_ = registered;
  }

  void update_geometry(const std::optional<protocol::BoundsDip>& bounds, bool unoccluded) {
    std::lock_guard<std::mutex> lock(shared_->mu);
    if (shared_->active) {
      shared_->bounds = bounds;
      shared_->unoccluded = unoccluded;
    }
  }

  void mark_synthetic_activity(int64_t duration_ms = 180) {
    const int64_t until = steady_now_ms() + std::max<int64_t>(20, duration_ms);
    std::lock_guard<std::mutex> lock(shared_->mu);
    if (until > shared_->suppress_until_ms) {
      shared_->suppress_until_ms = until;
    }
  }

  Snapshot snapshot() const {
    std::lock_guard<std::mutex> lock(shared_->mu);
    return Snapshot{shared_->hint_seq, shared_->hint_point, shared_->takeover_triggered};
  }

  void stop() {
    {
      std::lock_guard<std::mutex> lock(shared_->mu);
      shared_->active = false;
    }
    if (!conn_) return;

    if (filter_id_ != 0) {
      g_dbus_connection_remove_filter(conn_, filter_id_);
      filter_id_ = 0;
    }
    if (registered_event_) {
      GVariant* r = g_dbus_connection_call_sync(
          conn_,
          "org.a11y.atspi.Registry",
          "/org/a11y/atspi/registry",
          "org.a11y.atspi.Registry",
          "DeregisterEvent",
          g_variant_new("(s)", "mouse:button"),
          nullptr,
          G_DBUS_CALL_FLAGS_NONE,
          400,
          nullptr,
          nullptr);
      if (r) g_variant_unref(r);
      registered_event_ = false;
    }
    GVariant* rm = g_dbus_connection_call_sync(
        conn_,
        "org.freedesktop.DBus",
        "/org/freedesktop/DBus",
        "org.freedesktop.DBus",
        "RemoveMatch",
        g_variant_new("(s)", kAtspiMouseButtonMatchRule),
        nullptr,
        G_DBUS_CALL_FLAGS_NONE,
        400,
        nullptr,
        nullptr);
    if (rm) g_variant_unref(rm);

    g_dbus_connection_close_sync(conn_, nullptr, nullptr);
    g_object_unref(conn_);
    conn_ = nullptr;
  }

 private:
  struct SharedState {
    std::mutex mu;
    bool active = false;
    std::optional<protocol::BoundsDip> bounds;
    bool unoccluded = true;
    int64_t suppress_until_ms = 0;
    int64_t last_click_ms = 0;
    int hint_seq = 0;
    std::optional<protocol::PointDip> hint_point;
    bool takeover_triggered = false;
  };

  static GDBusMessage* on_dbus_message(GDBusConnection* conn, GDBusMessage* msg,
                                       gboolean incoming, gpointer user_data) {
    (void)conn;
    if (!incoming || !msg || !user_data) {
      return msg;
    }
    if (g_dbus_message_get_message_type(msg) != G_DBUS_MESSAGE_TYPE_SIGNAL) {
      return msg;
    }
    const gchar* iface = g_dbus_message_get_interface(msg);
    const gchar* member = g_dbus_message_get_member(msg);
    if (!iface || !member ||
        std::strcmp(iface, "org.a11y.atspi.Event.Mouse") != 0 ||
        std::strcmp(member, "Button") != 0) {
      return msg;
    }

    GVariant* body = g_dbus_message_get_body(msg);
    if (!body || !g_variant_is_container(body) || g_variant_n_children(body) < 3) {
      return msg;
    }

    GVariant* c0 = g_variant_get_child_value(body, 0);
    GVariant* c1 = g_variant_get_child_value(body, 1);
    GVariant* c2 = g_variant_get_child_value(body, 2);

    bool is_press = false;
    double px = 0.0;
    double py = 0.0;
    if (c0 && g_variant_is_of_type(c0, G_VARIANT_TYPE_STRING)) {
      const gchar* detail = g_variant_get_string(c0, nullptr);
      // AT-SPI 鼠标按键按下事件为 "1p"（左键按下）或 "3p"（右键按下）
      if (detail && (std::strcmp(detail, "1p") == 0 || std::strcmp(detail, "3p") == 0)) {
        is_press = true;
      }
    }
    if (is_press && c1 && c2 &&
        g_variant_is_of_type(c1, G_VARIANT_TYPE_INT32) &&
        g_variant_is_of_type(c2, G_VARIANT_TYPE_INT32)) {
      px = static_cast<double>(g_variant_get_int32(c1));
      py = static_cast<double>(g_variant_get_int32(c2));
    } else {
      is_press = false;
    }

    if (c0) g_variant_unref(c0);
    if (c1) g_variant_unref(c1);
    if (c2) g_variant_unref(c2);

    if (!is_press) {
      return msg;
    }

    auto* holder = static_cast<std::shared_ptr<SharedState>*>(user_data);
    if (!holder || !(*holder)) {
      return msg;
    }
    SharedState& st = **holder;
    const int64_t now = steady_now_ms();

    std::lock_guard<std::mutex> lock(st.mu);
    if (!st.active || st.takeover_triggered || !st.unoccluded || !st.bounds.has_value() ||
        now < st.suppress_until_ms) {
      return msg;
    }
    if (!bounds_contains_point(*st.bounds, px, py)) {
      return msg;
    }

    const protocol::PointDip pt{px, py};
    if (st.last_click_ms > 0 && (now - st.last_click_ms) <= kDoubleClickTakeoverWindowMs) {
      st.takeover_triggered = true;
      st.last_click_ms = 0;
      st.hint_point = pt;
    } else {
      st.last_click_ms = now;
      ++st.hint_seq;
      st.hint_point = pt;
    }
    return msg;
  }

  std::shared_ptr<SharedState> shared_;
  GDBusConnection* conn_ = nullptr;
  guint filter_id_ = 0;
  bool registered_event_ = false;
};

struct SnapshotNodeEntry {
  std::string ref;
  GObjPtr<AtspiAccessible> element;
  std::string dbus_name;
  std::string object_path;
  std::string canonical_role;
  std::vector<std::string> allowed_actions;
  std::optional<std::string> baseline_value;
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
  std::string app_name;
  std::string window_title;
  pid_t pid = 0;
  std::string launch_id;
  std::string dbus_unique_name;
  std::string object_path;
  GObjPtr<AtspiAccessible> window;
};

struct WindowVerifyInfo {
  std::optional<protocol::BoundsDip> bounds;
  bool frontmost = false;
  bool minimized = false;
  bool occluded = false;
};

}  // namespace

struct AtspiEngine::Impl {
  explicit Impl(protocol::RequestRegistry& reg)
      : registry(reg), self_pid(getpid()), parent_pid(getppid()) {
    int rc = atspi_init();
    atspi_ready = (rc == 0 || rc == 1);
  }

  ~Impl() { release_all(); }

  void release_all() {
    click_watcher.stop();
    bound.reset();
    current_snapshot.reset();
    registry.abort_all();
    flock_guard.release();
  }

  static json::Object act_err(const std::string& delivery, const std::string& code, const std::string& msg) {
    return json::Object{
        {"ok", false},
        {"delivery", delivery},
        {"error_code", code},
        {"error_message", msg},
    };
  }

  static bool parse_linux_fingerprint(const std::string& fp, pid_t& out_pid, std::string& out_launch,
                                      std::string& out_bus, std::string& out_path) {
    // Format: linux:<pid>:<launch_id>:<dbus_unique_name>:<object_path>
    size_t p1 = fp.find(':');
    if (p1 == std::string::npos || fp.substr(0, p1) != "linux") return false;
    size_t p2 = fp.find(':', p1 + 1);
    if (p2 == std::string::npos) return false;
    size_t p3 = fp.find(':', p2 + 1);
    if (p3 == std::string::npos) return false;
    size_t p4 = fp.find(':', p3 + 1);
    if (p4 == std::string::npos) return false;

    try {
      out_pid = static_cast<pid_t>(std::stol(fp.substr(p1 + 1, p2 - p1 - 1)));
      out_launch = fp.substr(p2 + 1, p3 - p2 - 1);
      out_bus = fp.substr(p3 + 1, p4 - p3 - 1);
      out_path = fp.substr(p4 + 1);
    } catch (...) {
      return false;
    }
    return out_pid > 0 && !out_launch.empty() && !out_bus.empty() && !out_path.empty();
  }

  GObjPtr<AtspiAccessible> find_matching_window(pid_t target_pid, const std::string& bus_name,
                                                const std::string& obj_path) {
    if (!atspi_ready) return {};
    GObjPtr<AtspiAccessible> desktop(atspi_get_desktop(0));
    if (!desktop) return {};

    GError* err = nullptr;
    gint app_count = atspi_accessible_get_child_count(desktop.get(), &err);
    if (err) {
      g_error_free(err);
      err = nullptr;
    }

    for (gint i = 0; i < app_count; ++i) {
      GObjPtr<AtspiAccessible> app(atspi_accessible_get_child_at_index(desktop.get(), i, &err));
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      if (!app) continue;

      gint app_pid = atspi_accessible_get_process_id(app.get(), &err);
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      if (app_pid != target_pid) continue;

      if (get_dbus_unique_name(app.get()) != bus_name) continue;

      gint win_count = atspi_accessible_get_child_count(app.get(), &err);
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      for (gint w = 0; w < win_count; ++w) {
        GObjPtr<AtspiAccessible> win(atspi_accessible_get_child_at_index(app.get(), w, &err));
        if (err) {
          g_error_free(err);
          err = nullptr;
        }
        if (!win) continue;
        if (get_atspi_object_path(win.get()) == obj_path && !has_atspi_state(win.get(), ATSPI_STATE_DEFUNCT)) {
          return win;
        }
      }
    }
    return {};
  }

  bool is_overlapped_by_active_window_x11(const protocol::BoundsDip& target_bounds,
                                          const std::string& target_bus,
                                          const std::string& target_path) const {
    if (!atspi_ready) return false;
    const double target_area = target_bounds.width * target_bounds.height;
    if (target_area <= 1.0) return true;

    GObjPtr<AtspiAccessible> desktop(atspi_get_desktop(0));
    if (!desktop) return false;

    GError* err = nullptr;
    gint app_count = atspi_accessible_get_child_count(desktop.get(), &err);
    if (err) {
      g_error_free(err);
      err = nullptr;
    }
    for (gint i = 0; i < app_count; ++i) {
      GObjPtr<AtspiAccessible> app(atspi_accessible_get_child_at_index(desktop.get(), i, &err));
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      if (!app) continue;

      gint app_pid = atspi_accessible_get_process_id(app.get(), &err);
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      if (app_pid == self_pid) continue;

      const std::string bus = get_dbus_unique_name(app.get());
      gint win_count = atspi_accessible_get_child_count(app.get(), &err);
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      for (gint w = 0; w < win_count; ++w) {
        GObjPtr<AtspiAccessible> win(atspi_accessible_get_child_at_index(app.get(), w, &err));
        if (err) {
          g_error_free(err);
          err = nullptr;
        }
        if (!win) continue;
        if (bus == target_bus && get_atspi_object_path(win.get()) == target_path) continue;
        if (has_atspi_state(win.get(), ATSPI_STATE_DEFUNCT) ||
            has_atspi_state(win.get(), ATSPI_STATE_ICONIFIED) ||
            !has_atspi_state(win.get(), ATSPI_STATE_ACTIVE)) {
          continue;
        }
        auto other_b = read_atspi_bounds(win.get(), false);
        if (other_b.has_value() && bounds_intersection_area(target_bounds, *other_b) * 20.0 >= target_area) {
          return true;
        }
      }
    }
    return false;
  }

  bool verify_bound_window(const SessionProbeInfo& probe, WindowVerifyInfo& out_info,
                           std::string& err_code, std::string& err_msg) {
    if (!probe.active_local_session) {
      err_code = "session_unavailable";
      err_msg = "Active local graphical session lost";
      return false;
    }
    if (probe.screen_locked) {
      err_code = "screen_locked";
      err_msg = "Graphical session is locked";
      return false;
    }
    if (has_atspi_state(bound->window.get(), ATSPI_STATE_DEFUNCT)) {
      err_code = "target_lost";
      err_msg = "AT-SPI window became defunct";
      return false;
    }
    if (read_proc_starttime(bound->pid) != bound->launch_id) {
      err_code = "target_lost";
      err_msg = "Target process /proc starttime mismatch";
      return false;
    }
    if (get_dbus_unique_name(bound->window.get()) != bound->dbus_unique_name ||
        get_atspi_object_path(bound->window.get()) != bound->object_path) {
      err_code = "target_lost";
      err_msg = "Bound AT-SPI bus identity changed";
      return false;
    }

    auto live = find_matching_window(bound->pid, bound->dbus_unique_name, bound->object_path);
    if (!live) {
      err_code = "target_lost";
      err_msg = "Bound window no longer present on AT-SPI bus";
      return false;
    }

    const bool wayland = (probe.session_type == "wayland");
    const bool showing = has_atspi_state(live.get(), ATSPI_STATE_VISIBLE) &&
                         has_atspi_state(live.get(), ATSPI_STATE_SHOWING);
    out_info.minimized = has_atspi_state(live.get(), ATSPI_STATE_ICONIFIED);
    out_info.frontmost = !out_info.minimized && has_atspi_state(live.get(), ATSPI_STATE_ACTIVE);
    out_info.bounds = read_atspi_bounds(live.get(), wayland);

    if (out_info.minimized || !showing) {
      out_info.occluded = true;
    } else if (!wayland && !out_info.frontmost && out_info.bounds.has_value()) {
      out_info.occluded = is_overlapped_by_active_window_x11(*out_info.bounds, bound->dbus_unique_name,
                                                             bound->object_path);
    } else {
      out_info.occluded = false;
    }
    return true;
  }

  static bool is_atspi_password(AtspiAccessible* el) {
    if (!el) return false;
    GError* err = nullptr;
    AtspiRole r = atspi_accessible_get_role(el, &err);
    if (err) g_error_free(err);
    return r == ATSPI_ROLE_PASSWORD_TEXT;
  }

  bool element_belongs_to_bound_window(AtspiAccessible* el) const {
    if (!el || !bound) return false;
    return get_dbus_unique_name(el) == bound->dbus_unique_name;
  }

  GObjPtr<AtspiAccessible> hit_test_deepest_at_screen_point(gint sx, gint sy) const {
    if (!bound || !bound->window) return {};
    GObjPtr<AtspiAccessible> cur = bound->window;
    GObjPtr<AtspiAccessible> best;
    for (int depth = 0; depth < 10 && cur; ++depth) {
      GObjPtr<AtspiComponent> comp(atspi_accessible_get_component_iface(cur.get()));
      if (!comp) break;
      GError* err = nullptr;
      GObjPtr<AtspiAccessible> child(
          atspi_component_get_accessible_at_point(comp.get(), sx, sy, ATSPI_COORD_TYPE_SCREEN, &err));
      if (err) {
        g_error_free(err);
      }
      if (!child || !element_belongs_to_bound_window(child.get()) ||
          get_atspi_object_path(child.get()) == get_atspi_object_path(cur.get())) {
        break;
      }
      best = child;
      cur = std::move(child);
    }
    return best;
  }

  const SnapshotNodeEntry* find_snapshot_entry_at_point(double sx, double sy, const ActiveSnapshot& snap,
                                                        const char* preferred_action) const {
    const SnapshotNodeEntry* best = nullptr;
    double best_area = 0.0;
    for (const auto& [k, entry] : snap.refs) {
      (void)k;
      if (!entry.bounds_dip.has_value() || !bounds_contains_point(*entry.bounds_dip, sx, sy)) continue;
      if (preferred_action) {
        if (std::find(entry.allowed_actions.begin(), entry.allowed_actions.end(), preferred_action) ==
            entry.allowed_actions.end()) {
          continue;
        }
      }
      const double area = entry.bounds_dip->width * entry.bounds_dip->height;
      if (area <= 0.0) continue;
      if (!best || area < best_area) {
        best = &entry;
        best_area = area;
      }
    }
    return best;
  }

  GObjPtr<AtspiAccessible> find_focused_descendant(AtspiAccessible* root, int depth, size_t& visited) const {
    if (!root || depth > protocol::kMaxObserveDepth || visited >= protocol::kMaxObserveNodes) {
      return {};
    }
    ++visited;
    if (has_atspi_state(root, ATSPI_STATE_DEFUNCT)) return {};
    if (depth > 0 && has_atspi_state(root, ATSPI_STATE_FOCUSED)) {
      return GObjPtr<AtspiAccessible>::retain(root);
    }
    GError* err = nullptr;
    gint count = atspi_accessible_get_child_count(root, &err);
    if (err) {
      g_error_free(err);
      return {};
    }
    for (gint i = 0; i < count && visited < protocol::kMaxObserveNodes; ++i) {
      GObjPtr<AtspiAccessible> child(atspi_accessible_get_child_at_index(root, i, &err));
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      if (!child) continue;
      if (auto found = find_focused_descendant(child.get(), depth + 1, visited)) {
        return found;
      }
    }
    return {};
  }

  GObjPtr<AtspiAccessible> find_scrollbar_descendant(AtspiAccessible* root, bool vertical,
                                                     int depth, size_t& visited) const {
    if (!root || depth > protocol::kMaxObserveDepth || visited >= protocol::kMaxObserveNodes) {
      return {};
    }
    ++visited;
    if (has_atspi_state(root, ATSPI_STATE_DEFUNCT)) return {};

    GError* err = nullptr;
    AtspiRole r = atspi_accessible_get_role(root, &err);
    if (err) {
      g_error_free(err);
      err = nullptr;
    }
    if (r == ATSPI_ROLE_SCROLL_BAR) {
      const bool orientation_ok =
          vertical ? (has_atspi_state(root, ATSPI_STATE_VERTICAL) || !has_atspi_state(root, ATSPI_STATE_HORIZONTAL))
                   : has_atspi_state(root, ATSPI_STATE_HORIZONTAL);
      if (orientation_ok) {
        GObjPtr<AtspiValue> v(atspi_accessible_get_value_iface(root));
        if (v) {
          return GObjPtr<AtspiAccessible>::retain(root);
        }
      }
    }

    gint count = atspi_accessible_get_child_count(root, &err);
    if (err) {
      g_error_free(err);
      return {};
    }
    for (gint i = 0; i < count && visited < protocol::kMaxObserveNodes; ++i) {
      GObjPtr<AtspiAccessible> child(atspi_accessible_get_child_at_index(root, i, &err));
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      if (!child) continue;
      if (auto found = find_scrollbar_descendant(child.get(), vertical, depth + 1, visited)) {
        return found;
      }
    }
    return {};
  }

  enum class SemanticOutcome {
    Dispatched,
    NotHandled,
    PasswordForbidden,
  };

  SemanticOutcome try_semantic_click_at(const protocol::PointDip& pt, bool right_btn,
                                        const ActiveSnapshot& snap) {
    std::vector<GObjPtr<AtspiAccessible>> candidates;

    if (auto hit = hit_test_deepest_at_screen_point(static_cast<gint>(std::llround(pt.x)),
                                                    static_cast<gint>(std::llround(pt.y)))) {
      if (is_atspi_password(hit.get())) return SemanticOutcome::PasswordForbidden;
      candidates.push_back(hit);
      GObjPtr<AtspiAccessible> cur = hit;
      for (int i = 0; i < 5; ++i) {
        GError* err = nullptr;
        GObjPtr<AtspiAccessible> parent(atspi_accessible_get_parent(cur.get(), &err));
        if (err) g_error_free(err);
        if (!parent || !element_belongs_to_bound_window(parent.get()) ||
            get_atspi_object_path(parent.get()) == bound->object_path) {
          break;
        }
        candidates.push_back(parent);
        cur = std::move(parent);
      }
    }

    if (const auto* snap_press = find_snapshot_entry_at_point(pt.x, pt.y, snap, "press")) {
      if (snap_press->canonical_role == "password_field" || is_atspi_password(snap_press->element.get())) {
        return SemanticOutcome::PasswordForbidden;
      }
      candidates.push_back(snap_press->element);
    } else if (const auto* snap_edit = find_snapshot_entry_at_point(pt.x, pt.y, snap, "set_value")) {
      if (snap_edit->canonical_role == "password_field" || is_atspi_password(snap_edit->element.get())) {
        return SemanticOutcome::PasswordForbidden;
      }
      candidates.push_back(snap_edit->element);
    }

    for (const auto& cand : candidates) {
      if (!cand || has_atspi_state(cand.get(), ATSPI_STATE_DEFUNCT)) continue;
      if (is_atspi_password(cand.get())) return SemanticOutcome::PasswordForbidden;
      if (!has_atspi_state(cand.get(), ATSPI_STATE_ENABLED) ||
          !has_atspi_state(cand.get(), ATSPI_STATE_SENSITIVE)) {
        continue;
      }
      GError* err = nullptr;
      AtspiRole raw_role = atspi_accessible_get_role(cand.get(), &err);
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      if (map_atspi_role(raw_role) == "window") continue;

      GObjPtr<AtspiAction> act_if(atspi_accessible_get_action_iface(cand.get()));
      if (act_if) {
        gint idx = find_matching_atspi_action_index(act_if.get(), right_btn);
        if (idx >= 0) {
          click_watcher.mark_synthetic_activity(180);
          gboolean ok = atspi_action_do_action(act_if.get(), idx, &err);
          if (err) {
            g_error_free(err);
            err = nullptr;
          } else if (ok == TRUE) {
            return SemanticOutcome::Dispatched;
          }
        }
      }

      if (!right_btn &&
          (has_atspi_state(cand.get(), ATSPI_STATE_EDITABLE) ||
           has_atspi_state(cand.get(), ATSPI_STATE_FOCUSABLE))) {
        GObjPtr<AtspiComponent> comp(atspi_accessible_get_component_iface(cand.get()));
        if (comp) {
          gboolean ok = atspi_component_grab_focus(comp.get(), &err);
          if (err) {
            g_error_free(err);
            err = nullptr;
          } else if (ok == TRUE) {
            return SemanticOutcome::Dispatched;
          }
        }
      }
    }
    return SemanticOutcome::NotHandled;
  }

  SemanticOutcome try_semantic_type(const std::string& text,
                                    const std::optional<protocol::PointDip>& pt,
                                    const ActiveSnapshot& snap) {
    GObjPtr<AtspiAccessible> target;
    if (pt.has_value()) {
      target = hit_test_deepest_at_screen_point(static_cast<gint>(std::llround(pt->x)),
                                                static_cast<gint>(std::llround(pt->y)));
      if (target && is_atspi_password(target.get())) {
        return SemanticOutcome::PasswordForbidden;
      }
      if (!target) {
        if (const auto* snap_edit = find_snapshot_entry_at_point(pt->x, pt->y, snap, "set_value")) {
          if (snap_edit->canonical_role == "password_field" || is_atspi_password(snap_edit->element.get())) {
            return SemanticOutcome::PasswordForbidden;
          }
          target = snap_edit->element;
        }
      }
    } else if (bound && bound->window) {
      size_t visited = 0;
      target = find_focused_descendant(bound->window.get(), 0, visited);
      if (target && is_atspi_password(target.get())) {
        return SemanticOutcome::PasswordForbidden;
      }
      if (!target) {
        // 若窗口内恰好仅有一个可编辑文本节点，则自动定位该输入框执行无感写入。
        const SnapshotNodeEntry* sole_edit = nullptr;
        size_t edit_count = 0;
        for (const auto& [k, entry] : snap.refs) {
          (void)k;
          if (std::find(entry.allowed_actions.begin(), entry.allowed_actions.end(), "set_value") !=
              entry.allowed_actions.end()) {
            sole_edit = &entry;
            ++edit_count;
          }
        }
        if (edit_count == 1 && sole_edit) {
          target = sole_edit->element;
        }
      }
    }

    if (!target) return SemanticOutcome::NotHandled;

    GObjPtr<AtspiAccessible> cur = target;
    for (int i = 0; i < 4 && cur; ++i) {
      if (is_atspi_password(cur.get())) return SemanticOutcome::PasswordForbidden;
      if (has_atspi_state(cur.get(), ATSPI_STATE_EDITABLE)) {
        GObjPtr<AtspiEditableText> ed(atspi_accessible_get_editable_text_iface(cur.get()));
        if (ed) {
          GError* err = nullptr;
          gint insert_pos = 0;
          std::string existing;
          GObjPtr<AtspiText> txt(atspi_accessible_get_text_iface(cur.get()));
          if (txt) {
            gint count = atspi_text_get_character_count(txt.get(), &err);
            if (err) {
              g_error_free(err);
              err = nullptr;
              count = 0;
            }
            if (count > 0) {
              existing = safe_atspi_string(atspi_text_get_text(txt.get(), 0, count, &err));
              if (err) {
                g_error_free(err);
                err = nullptr;
              }
            }
            gint caret = atspi_text_get_caret_offset(txt.get(), &err);
            if (err) {
              g_error_free(err);
              err = nullptr;
              caret = -1;
            }
            insert_pos = (caret >= 0 && caret <= count) ? caret : count;
          }

          gboolean ok = atspi_editable_text_insert_text(
              ed.get(), insert_pos, text.c_str(), static_cast<gint>(text.size()), &err);
          if (err) {
            g_error_free(err);
            err = nullptr;
            ok = FALSE;
          }
          if (ok == TRUE) {
            return SemanticOutcome::Dispatched;
          }

          std::string combined = existing + text;
          ok = atspi_editable_text_set_text_contents(ed.get(), combined.c_str(), &err);
          if (err) {
            g_error_free(err);
            err = nullptr;
            ok = FALSE;
          }
          if (ok == TRUE) {
            return SemanticOutcome::Dispatched;
          }
        }
      }

      GError* err = nullptr;
      GObjPtr<AtspiAccessible> parent(atspi_accessible_get_parent(cur.get(), &err));
      if (err) g_error_free(err);
      if (!parent || !element_belongs_to_bound_window(parent.get()) ||
          get_atspi_object_path(parent.get()) == bound->object_path) {
        break;
      }
      cur = std::move(parent);
    }
    return SemanticOutcome::NotHandled;
  }

  bool try_semantic_scroll(const std::optional<protocol::PointDip>& pt, int dx, int dy) {
    if (!bound || !bound->window) return false;

    auto adjust_bar = [](AtspiAccessible* bar, int delta) -> bool {
      if (!bar || delta == 0) return false;
      GObjPtr<AtspiValue> val_if(atspi_accessible_get_value_iface(bar));
      if (!val_if) return false;
      GError* err = nullptr;
      const double min_v = atspi_value_get_minimum_value(val_if.get(), &err);
      if (err) {
        g_error_free(err);
        return false;
      }
      const double max_v = atspi_value_get_maximum_value(val_if.get(), &err);
      if (err) {
        g_error_free(err);
        return false;
      }
      const double cur_v = atspi_value_get_current_value(val_if.get(), &err);
      if (err) {
        g_error_free(err);
        return false;
      }
      const double span = max_v - min_v;
      if (span <= 0.0) return false;
      // 负 delta_y 表示向下滚动内容（滚动条值增大），正 delta_y 表示向上滚动（滚动条值减小）。
      const double step = (-static_cast<double>(delta) / 600.0) * span;
      const double next_v = std::min(std::max(cur_v + step, min_v), max_v);
      gboolean ok = atspi_value_set_current_value(val_if.get(), next_v, &err);
      if (err) {
        g_error_free(err);
        return false;
      }
      return ok == TRUE;
    };

    GObjPtr<AtspiAccessible> hit_container;
    if (pt.has_value()) {
      hit_container = hit_test_deepest_at_screen_point(static_cast<gint>(std::llround(pt->x)),
                                                       static_cast<gint>(std::llround(pt->y)));
    }

    auto find_bar_near_or_in_window = [&](bool vertical) -> GObjPtr<AtspiAccessible> {
      GObjPtr<AtspiAccessible> cur = hit_container;
      for (int up = 0; up < 5 && cur; ++up) {
        size_t visited = 0;
        if (auto bar = find_scrollbar_descendant(cur.get(), vertical, 0, visited)) {
          return bar;
        }
        GError* err = nullptr;
        GObjPtr<AtspiAccessible> parent(atspi_accessible_get_parent(cur.get(), &err));
        if (err) g_error_free(err);
        if (!parent || !element_belongs_to_bound_window(parent.get())) break;
        cur = std::move(parent);
      }
      size_t visited = 0;
      return find_scrollbar_descendant(bound->window.get(), vertical, 0, visited);
    };

    bool any_ok = false;
    if (dy != 0) {
      if (auto vbar = find_bar_near_or_in_window(true)) {
        any_ok = adjust_bar(vbar.get(), dy) || any_ok;
      }
    }
    if (dx != 0) {
      if (auto hbar = find_bar_near_or_in_window(false)) {
        any_ok = adjust_bar(hbar.get(), dx) || any_ok;
      }
    }
    return any_ok;
  }

  SemanticOutcome try_semantic_key(const std::string& key_lower) {
    if (!bound || !bound->window) return SemanticOutcome::NotHandled;
    size_t visited = 0;
    auto focused = find_focused_descendant(bound->window.get(), 0, visited);
    if (!focused) return SemanticOutcome::NotHandled;
    if (is_atspi_password(focused.get())) return SemanticOutcome::PasswordForbidden;

    GError* err = nullptr;
    if (key_lower == "enter" || key_lower == "return" || key_lower == "space" ||
        key_lower == "ctrl+enter" || key_lower == "cmd+enter") {
      GObjPtr<AtspiAction> act_if(atspi_accessible_get_action_iface(focused.get()));
      if (act_if) {
        gint idx = find_matching_atspi_action_index(act_if.get(), false);
        if (idx >= 0) {
          gboolean ok = atspi_action_do_action(act_if.get(), idx, &err);
          if (err) {
            g_error_free(err);
            return SemanticOutcome::NotHandled;
          }
          if (ok == TRUE) return SemanticOutcome::Dispatched;
        }
      }
      return SemanticOutcome::NotHandled;
    }

    GObjPtr<AtspiText> txt(atspi_accessible_get_text_iface(focused.get()));
    GObjPtr<AtspiEditableText> ed(atspi_accessible_get_editable_text_iface(focused.get()));
    if (!txt) return SemanticOutcome::NotHandled;

    gint count = atspi_text_get_character_count(txt.get(), &err);
    if (err) {
      g_error_free(err);
      return SemanticOutcome::NotHandled;
    }
    gint caret = atspi_text_get_caret_offset(txt.get(), &err);
    if (err) {
      g_error_free(err);
      err = nullptr;
      caret = count;
    }

    if (key_lower == "home") {
      gboolean ok = atspi_text_set_caret_offset(txt.get(), 0, &err);
      if (err) g_error_free(err);
      return ok == TRUE ? SemanticOutcome::Dispatched : SemanticOutcome::NotHandled;
    }
    if (key_lower == "end") {
      gboolean ok = atspi_text_set_caret_offset(txt.get(), count, &err);
      if (err) g_error_free(err);
      return ok == TRUE ? SemanticOutcome::Dispatched : SemanticOutcome::NotHandled;
    }
    if (key_lower == "ctrl+a" || key_lower == "cmd+a") {
      gboolean ok = atspi_text_add_selection(txt.get(), 0, count, &err);
      if (err) g_error_free(err);
      return ok == TRUE ? SemanticOutcome::Dispatched : SemanticOutcome::NotHandled;
    }

    if (!ed || !has_atspi_state(focused.get(), ATSPI_STATE_EDITABLE)) {
      return SemanticOutcome::NotHandled;
    }

    if (key_lower == "backspace" && caret > 0) {
      gboolean ok = atspi_editable_text_delete_text(ed.get(), caret - 1, caret, &err);
      if (err) g_error_free(err);
      return ok == TRUE ? SemanticOutcome::Dispatched : SemanticOutcome::NotHandled;
    }
    if (key_lower == "delete" && caret >= 0 && caret < count) {
      gboolean ok = atspi_editable_text_delete_text(ed.get(), caret, caret + 1, &err);
      if (err) g_error_free(err);
      return ok == TRUE ? SemanticOutcome::Dispatched : SemanticOutcome::NotHandled;
    }
    if (key_lower == "ctrl+c" || key_lower == "cmd+c") {
      gint start_pos = 0;
      gint end_pos = count;
      if (atspi_text_get_n_selections(txt.get(), nullptr) > 0) {
        if (AtspiRange* r = atspi_text_get_selection(txt.get(), 0, nullptr)) {
          start_pos = r->start_offset;
          end_pos = r->end_offset;
          g_free(r);
        }
      }
      gboolean ok = atspi_editable_text_copy_text(ed.get(), start_pos, end_pos, &err);
      if (err) g_error_free(err);
      return ok == TRUE ? SemanticOutcome::Dispatched : SemanticOutcome::NotHandled;
    }
    if (key_lower == "ctrl+x" || key_lower == "cmd+x") {
      gint start_pos = 0;
      gint end_pos = count;
      if (atspi_text_get_n_selections(txt.get(), nullptr) > 0) {
        if (AtspiRange* r = atspi_text_get_selection(txt.get(), 0, nullptr)) {
          start_pos = r->start_offset;
          end_pos = r->end_offset;
          g_free(r);
        }
      }
      gboolean ok = atspi_editable_text_cut_text(ed.get(), start_pos, end_pos, &err);
      if (err) g_error_free(err);
      return ok == TRUE ? SemanticOutcome::Dispatched : SemanticOutcome::NotHandled;
    }
    if (key_lower == "ctrl+v" || key_lower == "cmd+v") {
      gint pos = (caret >= 0 && caret <= count) ? caret : count;
      gboolean ok = atspi_editable_text_paste_text(ed.get(), pos, &err);
      if (err) g_error_free(err);
      return ok == TRUE ? SemanticOutcome::Dispatched : SemanticOutcome::NotHandled;
    }
    return SemanticOutcome::NotHandled;
  }

  void walk_atspi_tree(AtspiAccessible* el, int depth, bool wayland, const protocol::MonotonicDeadline& deadline,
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
    if (has_atspi_state(el, ATSPI_STATE_DEFUNCT)) {
      return;
    }

    GError* err = nullptr;
    AtspiRole raw_role = atspi_accessible_get_role(el, &err);
    if (err) {
      g_error_free(err);
      err = nullptr;
    }
    bool is_pw = (raw_role == ATSPI_ROLE_PASSWORD_TEXT);
    std::string role = map_atspi_role(raw_role);
    std::string label = safe_atspi_string(atspi_accessible_get_name(el, &err));
    if (err) {
      g_error_free(err);
      err = nullptr;
    }

    std::optional<std::string> val_opt;
    std::vector<std::string> actions;

    if (!is_pw) {
      GObjPtr<AtspiText> text_if(atspi_accessible_get_text_iface(el));
      if (text_if) {
        gint count = atspi_text_get_character_count(text_if.get(), &err);
        if (err) {
          g_error_free(err);
          err = nullptr;
        } else if (count > 0) {
          std::string s = safe_atspi_string(atspi_text_get_text(text_if.get(), 0, count, &err));
          if (err) {
            g_error_free(err);
            err = nullptr;
          } else if (!s.empty()) {
            val_opt = s;
          }
        }
      }

      if (role != "window" && role != "static_text" && has_atspi_state(el, ATSPI_STATE_EDITABLE)) {
        GObjPtr<AtspiEditableText> ed(atspi_accessible_get_editable_text_iface(el));
        if (ed) {
          actions.push_back("set_value");
        }
      }

      if (is_pressable_role(role)) {
        GObjPtr<AtspiAction> act_if(atspi_accessible_get_action_iface(el));
        if (act_if && find_matching_atspi_action_index(act_if.get(), false) >= 0) {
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
      auto saved_bounds = read_atspi_bounds(el, wayland);
      if (saved_bounds.has_value()) {
        node_obj["bounds_dip"] = saved_bounds->to_json();
      }
      nodes_arr.emplace_back(std::move(node_obj));

      SnapshotNodeEntry entry;
      entry.ref = ref;
      entry.element = GObjPtr<AtspiAccessible>::retain(el);
      entry.dbus_name = get_dbus_unique_name(el);
      entry.object_path = get_atspi_object_path(el);
      entry.canonical_role = role;
      entry.allowed_actions = is_pw ? std::vector<std::string>{} : actions;
      entry.baseline_value = is_pw ? std::nullopt : val_opt;
      entry.bounds_dip = saved_bounds;
      snap.refs.emplace(ref, std::move(entry));
    }

    if (nodes_arr.size() >= protocol::kMaxObserveNodes) {
      truncated = true;
      truncated_reason = "max_nodes";
      return;
    }

    gint child_count = atspi_accessible_get_child_count(el, &err);
    if (err) {
      g_error_free(err);
      err = nullptr;
      return;
    }
    for (gint i = 0; i < child_count && !truncated; ++i) {
      GObjPtr<AtspiAccessible> child(atspi_accessible_get_child_at_index(el, i, &err));
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      if (!child) continue;
      walk_atspi_tree(child.get(), depth + 1, wayland, deadline, nodes_arr, snap, used_bytes, truncated,
                      truncated_reason);
    }
  }

  protocol::RequestRegistry& registry;
  pid_t self_pid = 0;
  pid_t parent_pid = 0;
  bool atspi_ready = false;
  GraphicalSessionFlock flock_guard;
  HumanWindowClickWatcher click_watcher;
  std::optional<BoundWindowContext> bound;
  std::optional<ActiveSnapshot> current_snapshot;
};

AtspiEngine::AtspiEngine(protocol::RequestRegistry& registry)
    : impl_(std::make_unique<Impl>(registry)) {}

AtspiEngine::~AtspiEngine() = default;

json::Object AtspiEngine::handshake() const {
  auto probe = probe_session_environment();
  std::vector<std::string> missing = probe.missing_requirements;

  bool desktop_reachable = false;
  if (impl_->atspi_ready) {
    GObjPtr<AtspiAccessible> desktop(atspi_get_desktop(0));
    desktop_reachable = static_cast<bool>(desktop);
  }
  if (!desktop_reachable) {
    missing.push_back("atspi_unavailable");
  }

  bool semantic_ready = probe.active_local_session && !probe.screen_locked && desktop_reachable;
  json::Array missing_arr;
  for (const auto& m : missing) missing_arr.emplace_back(m);

#if defined(__aarch64__)
  const char* arch_str = "arm64";
#else
  const char* arch_str = "x64";
#endif

  json::Object caps{
      {"semantic_read", semantic_ready},
      {"semantic_write", semantic_ready && probe.independent_stop_ready},
      {"single_window_image", false},
      {"overlay_positioning", probe.overlay_positioning},
      {"independent_stop_ready", probe.independent_stop_ready},
      {"human_input_detection", semantic_ready && probe.session_type == "x11"},
      {"missing_requirements", std::move(missing_arr)},
  };

  return json::Object{
      {"protocol_version", protocol::kProtocolVersion},
      {"platform", "linux"},
      {"arch", arch_str},
      {"session_type", probe.session_type},
      {"helper_version", protocol::kHelperVersion},
      {"pid", static_cast<int64_t>(impl_->self_pid)},
      {"signing_subject", "elf-unsigned"},
      {"capabilities", std::move(caps)},
  };
}

bool AtspiEngine::list_windows(json::Object& out_result, std::string& err_code, std::string& err_msg) {
  auto probe = probe_session_environment();
  if (!probe.active_local_session) {
    err_code = "session_unavailable";
    err_msg = "No active local graphical session";
    return false;
  }
  if (probe.screen_locked) {
    err_code = "screen_locked";
    err_msg = "Graphical session is locked";
    return false;
  }
  if (!impl_->atspi_ready) {
    err_code = "atspi_unavailable";
    err_msg = "AT-SPI initialization failed";
    return false;
  }
  GObjPtr<AtspiAccessible> desktop(atspi_get_desktop(0));
  if (!desktop) {
    err_code = "atspi_unavailable";
    err_msg = "Unable to connect to AT-SPI desktop";
    return false;
  }

  const bool wayland = (probe.session_type == "wayland");
  json::Array windows_arr;
  GError* err = nullptr;
  gint app_count = atspi_accessible_get_child_count(desktop.get(), &err);
  if (err) {
    g_error_free(err);
    err = nullptr;
  }

  for (gint i = 0; i < app_count; ++i) {
    GObjPtr<AtspiAccessible> app(atspi_accessible_get_child_at_index(desktop.get(), i, &err));
    if (err) {
      g_error_free(err);
      err = nullptr;
    }
    if (!app) continue;

    pid_t pid = static_cast<pid_t>(atspi_accessible_get_process_id(app.get(), &err));
    if (err) {
      g_error_free(err);
      err = nullptr;
    }
    if (pid <= 0 || pid == impl_->self_pid || pid == impl_->parent_pid) {
      continue;
    }

    std::string app_name = safe_atspi_string(atspi_accessible_get_name(app.get(), &err));
    if (err) {
      g_error_free(err);
      err = nullptr;
    }
    std::string proc_comm = read_proc_comm(pid);
    if (is_denied_linux_app(app_name, proc_comm)) {
      continue;
    }

    std::string launch_id = read_proc_starttime(pid);
    std::string bus_name = get_dbus_unique_name(app.get());
    if (launch_id.empty() || bus_name.empty()) {
      continue;
    }

    gint win_count = atspi_accessible_get_child_count(app.get(), &err);
    if (err) {
      g_error_free(err);
      err = nullptr;
    }
    for (gint w = 0; w < win_count; ++w) {
      GObjPtr<AtspiAccessible> win(atspi_accessible_get_child_at_index(app.get(), w, &err));
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      if (!win) continue;

      if (has_atspi_state(win.get(), ATSPI_STATE_DEFUNCT) ||
          has_atspi_state(win.get(), ATSPI_STATE_ICONIFIED) ||
          !has_atspi_state(win.get(), ATSPI_STATE_VISIBLE)) {
        continue;
      }

      std::string obj_path = get_atspi_object_path(win.get());
      if (obj_path.empty()) continue;

      std::string title = safe_atspi_string(atspi_accessible_get_name(win.get(), &err));
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      std::string fp = "linux:" + std::to_string(pid) + ":" + launch_id + ":" + bus_name + ":" + obj_path;
      auto bounds = read_atspi_bounds(win.get(), wayland);
      bool focused = has_atspi_state(win.get(), ATSPI_STATE_ACTIVE);
      bool occluded = !has_atspi_state(win.get(), ATSPI_STATE_SHOWING) ||
                      (!wayland && !focused && bounds.has_value() &&
                       impl_->is_overlapped_by_active_window_x11(*bounds, bus_name, obj_path));

      std::string disambig = bus_name + " · " + obj_path;
      std::string display_app = app_name.empty() ? proc_comm : app_name;

      json::Object w_obj{
          {"fingerprint", fp},
          {"alias", display_app + " (" + bus_name + ")"},
          {"app_id", proc_comm.empty() ? display_app : proc_comm},
          {"app_name", display_app},
          {"pid", static_cast<int64_t>(pid)},
          {"launch_id", launch_id},
          {"window_id", obj_path},
          {"window_title", title},
          {"disambiguator", disambig},
          {"bounds_dip", bounds ? bounds->to_json() : json::Value(nullptr)},
          {"focused", focused},
          {"occluded", occluded},
      };
      windows_arr.emplace_back(std::move(w_obj));
    }
  }

  out_result = json::Object{{"windows", std::move(windows_arr)}};
  return true;
}

bool AtspiEngine::bind_window(const std::string& fingerprint, const std::string& lease_id, const std::string& lock_path,
                              json::Object& out_result, std::string& err_code, std::string& err_msg) {
  auto probe = probe_session_environment();
  if (!probe.active_local_session) {
    err_code = "session_unavailable";
    err_msg = "No active local graphical session";
    return false;
  }
  if (probe.screen_locked) {
    err_code = "screen_locked";
    err_msg = "Graphical session is locked";
    return false;
  }
  if (!impl_->atspi_ready) {
    err_code = "atspi_unavailable";
    err_msg = "AT-SPI bus unavailable";
    return false;
  }
  if (impl_->bound && impl_->bound->lease_id != lease_id) {
    err_code = "lock_busy";
    err_msg = "Another active lease is already bound";
    return false;
  }

  pid_t pid = 0;
  std::string launch_id, bus_name, obj_path;
  if (!Impl::parse_linux_fingerprint(fingerprint, pid, launch_id, bus_name, obj_path)) {
    err_code = "invalid_fingerprint";
    err_msg = "Malformed Linux AT-SPI fingerprint";
    return false;
  }
  if (pid == impl_->self_pid || pid == impl_->parent_pid) {
    err_code = "denied_target";
    err_msg = "Cannot bind Verdor or helper window";
    return false;
  }
  if (read_proc_starttime(pid) != launch_id) {
    err_code = "target_lost";
    err_msg = "Process starttime changed";
    return false;
  }

  std::string proc_comm = read_proc_comm(pid);
  if (is_denied_linux_app("", proc_comm)) {
    err_code = "denied_target";
    err_msg = "Target application is excluded by policy";
    return false;
  }

  auto win = impl_->find_matching_window(pid, bus_name, obj_path);
  if (!win) {
    err_code = "window_not_found";
    err_msg = "Exact AT-SPI window object not found";
    return false;
  }

  GError* err = nullptr;
  GObjPtr<AtspiAccessible> app(atspi_accessible_get_application(win.get(), &err));
  if (err) {
    g_error_free(err);
    err = nullptr;
  }
  std::string app_name = app ? safe_atspi_string(atspi_accessible_get_name(app.get(), &err)) : proc_comm;
  if (err) {
    g_error_free(err);
    err = nullptr;
  }

  if (is_denied_linux_app(app_name, proc_comm)) {
    err_code = "denied_target";
    err_msg = "Target application is excluded by policy";
    return false;
  }

  if (!impl_->flock_guard.acquire(lock_path, err_code, err_msg)) {
    return false;
  }

  std::string title = safe_atspi_string(atspi_accessible_get_name(win.get(), &err));
  if (err) g_error_free(err);
  const bool wayland = (probe.session_type == "wayland");
  auto bounds = read_atspi_bounds(win.get(), wayland);
  const bool unoccluded = !has_atspi_state(win.get(), ATSPI_STATE_ICONIFIED) &&
                          has_atspi_state(win.get(), ATSPI_STATE_SHOWING) &&
                          (wayland || has_atspi_state(win.get(), ATSPI_STATE_ACTIVE) ||
                           !bounds.has_value() ||
                           !impl_->is_overlapped_by_active_window_x11(*bounds, bus_name, obj_path));
  std::string display_app = app_name.empty() ? proc_comm : app_name;
  std::string alias = display_app + " (" + bus_name + ")";

  BoundWindowContext ctx;
  ctx.lease_id = lease_id;
  ctx.fingerprint = fingerprint;
  ctx.target_alias = alias;
  ctx.app_name = display_app;
  ctx.window_title = title;
  ctx.pid = pid;
  ctx.launch_id = launch_id;
  ctx.dbus_unique_name = bus_name;
  ctx.object_path = obj_path;
  ctx.window = std::move(win);
  impl_->bound = std::move(ctx);
  impl_->current_snapshot.reset();
  impl_->registry.reset();
  impl_->click_watcher.start(bounds, unoccluded);

  out_result = json::Object{
      {"bound", true},
      {"target_alias", alias},
      {"bounds_dip", bounds ? bounds->to_json() : json::Value(nullptr)},
      {"app_name", display_app},
      {"window_title", title},
  };
  return true;
}

bool AtspiEngine::observe(const std::string& lease_id, bool include_image, bool bounds_only,
                          const protocol::MonotonicDeadline& deadline, json::Object& out_result,
                          std::string& err_code, std::string& err_msg) {
  if (!impl_->bound || impl_->bound->lease_id != lease_id) {
    err_code = "invalid_lease";
    err_msg = "Lease is not bound";
    return false;
  }
  auto probe = probe_session_environment();
  WindowVerifyInfo v_info{};
  if (!impl_->verify_bound_window(probe, v_info, err_code, err_msg)) {
    return false;
  }
  impl_->click_watcher.update_geometry(v_info.bounds, !v_info.occluded && !v_info.minimized);

  std::string snapshot_id = generate_opaque_ref("snap");
  if (bounds_only) {
    out_result = json::Object{
        {"snapshot_id", snapshot_id},
        {"target_alive", true},
        {"frontmost", v_info.frontmost},
        {"bounds_dip", v_info.bounds ? v_info.bounds->to_json() : json::Value(nullptr)},
        {"nodes", json::Array{}},
        {"truncated", false},
    };
    return true;
  }

  ActiveSnapshot snap;
  snap.snapshot_id = snapshot_id;
  json::Array nodes_arr;
  size_t used_bytes = 0;
  bool truncated = false;
  std::string truncated_reason;

  impl_->walk_atspi_tree(impl_->bound->window.get(), 0, probe.session_type == "wayland", deadline,
                         nodes_arr, snap, used_bytes, truncated, truncated_reason);
  impl_->current_snapshot = std::move(snap);

  out_result = json::Object{
      {"snapshot_id", snapshot_id},
      {"target_alive", true},
      {"frontmost", v_info.frontmost},
      {"bounds_dip", v_info.bounds ? v_info.bounds->to_json() : json::Value(nullptr)},
      {"nodes", std::move(nodes_arr)},
      {"truncated", truncated},
  };
  if (truncated && !truncated_reason.empty()) {
    out_result["truncated_reason"] = truncated_reason;
  }
  if (include_image) {
    out_result["image_omitted_reason"] =
        (probe.session_type == "wayland")
            ? "screencast_portal_stream_required"
            : "single_window_capture_unavailable_in_v1_helper";
  }
  return true;
}

json::Object AtspiEngine::act(const protocol::ActParams& params,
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

  auto probe = probe_session_environment();
  if (!probe.independent_stop_ready) {
    return Impl::act_err("not_dispatched", "independent_stop_required", "Independent stop entry unavailable");
  }

  WindowVerifyInfo v_info{};
  std::string ec, em;
  if (!impl_->verify_bound_window(probe, v_info, ec, em)) {
    return Impl::act_err("not_dispatched", ec, em);
  }
  impl_->click_watcher.update_geometry(v_info.bounds, !v_info.occluded && !v_info.minimized);

  if (!impl_->current_snapshot || impl_->current_snapshot->snapshot_id != params.snapshot_id) {
    return Impl::act_err("not_dispatched", "stale_snapshot", "Snapshot is stale or superseded");
  }

  // 通用单窗动作：100% 升格为纯 AT-SPI D-Bus 后台语义操作（零 libxdo/xdotool、零物理鼠标与焦点劫持）。
  if (params.action == "click" || params.action == "scroll" ||
      params.action == "type" || params.action == "key") {
    auto resolve_point = [&](std::optional<protocol::PointDip>& out_pt) -> bool {
      if (!params.ratio_x.has_value() || !params.ratio_y.has_value()) return false;
      const double rx = *params.ratio_x;
      const double ry = *params.ratio_y;
      if (!std::isfinite(rx) || !std::isfinite(ry) || rx < 0.0 || rx > 1.0 || ry < 0.0 || ry > 1.0) {
        return false;
      }
      if (v_info.bounds.has_value() && v_info.bounds->width > 1.0 && v_info.bounds->height > 1.0) {
        const double crx = std::min(std::max(rx, 0.005), 0.995);
        const double cry = std::min(std::max(ry, 0.005), 0.995);
        out_pt = protocol::PointDip{
            v_info.bounds->x + crx * v_info.bounds->width,
            v_info.bounds->y + cry * v_info.bounds->height,
        };
      }
      return true;
    };

    std::optional<protocol::PointDip> pt;
    bool right_btn = false;
    int clicks = 1;
    int dx = 0;
    int dy = 0;
    std::string key_lower;

    if (params.action == "click") {
      if (!resolve_point(pt)) {
        return Impl::act_err("not_dispatched", "invalid_argument", "click requires valid ratio_x and ratio_y in [0, 1]");
      }
      const std::string btn = to_lower(params.button.value_or("left"));
      if (btn != "left" && btn != "right") {
        return Impl::act_err("not_dispatched", "invalid_argument", "button must be left or right");
      }
      right_btn = (btn == "right");
      clicks = params.clicks.value_or(1);
      if (clicks < 1 || clicks > 2) {
        return Impl::act_err("not_dispatched", "invalid_argument", "clicks must be 1 or 2");
      }
      if (!pt.has_value()) {
        return Impl::act_err(
            "not_dispatched",
            "wayland_bounds_unavailable",
            "Coordinate click unavailable on Wayland without window bounds; use semantic press/set_value with ref");
      }
    } else if (params.action == "scroll") {
      if (!resolve_point(pt)) {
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
        if (!resolve_point(pt)) {
          return Impl::act_err("not_dispatched", "invalid_argument", "type optional ratio_x/ratio_y must both be in [0, 1]");
        }
      }
    } else if (params.action == "key") {
      key_lower = to_lower(params.key.value_or(""));
      if (!is_allowed_key_shortcut(key_lower)) {
        return Impl::act_err("not_dispatched", "invalid_argument", "Unsupported or forbidden key shortcut");
      }
    }

    const json::Value bounds_json = v_info.bounds ? v_info.bounds->to_json() : json::Value(nullptr);
    const json::Value point_json = pt ? pt->to_json() : json::Value(nullptr);

    if (params.prepare_only) {
      return json::Object{
          {"ok", true},
          {"delivery", "not_dispatched"},
          {"bounds_dip", bounds_json},
          {"action_point_dip", point_json},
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

    if (params.action == "click" && pt.has_value()) {
      Impl::SemanticOutcome res = Impl::SemanticOutcome::NotHandled;
      for (int c = 0; c < clicks; ++c) {
        res = impl_->try_semantic_click_at(*pt, right_btn, consumed_snap);
        if (res != Impl::SemanticOutcome::Dispatched) break;
      }
      if (res == Impl::SemanticOutcome::PasswordForbidden) {
        return Impl::act_err("not_dispatched", "password_field_forbidden", "Password fields cannot be targeted");
      }
      if (res == Impl::SemanticOutcome::Dispatched) {
        return json::Object{
            {"ok", true},
            {"delivery", "dispatched"},
            {"bounds_dip", bounds_json},
            {"action_point_dip", point_json},
        };
      }
      return Impl::act_err("dispatched", "os_action_failed",
                           "No actionable AT-SPI semantic node at target point (physical pointer injection disabled on Linux)");
    }

    if (params.action == "scroll") {
      if (impl_->try_semantic_scroll(pt, dx, dy)) {
        return json::Object{
            {"ok", true},
            {"delivery", "dispatched"},
            {"bounds_dip", bounds_json},
            {"action_point_dip", point_json},
        };
      }
      return Impl::act_err("dispatched", "os_action_failed", "No AT-SPI scrollbar value interface available");
    }

    if (params.action == "type" && params.value.has_value()) {
      auto res = impl_->try_semantic_type(*params.value, pt, consumed_snap);
      if (res == Impl::SemanticOutcome::PasswordForbidden) {
        return Impl::act_err("not_dispatched", "password_field_forbidden", "Password fields cannot be targeted");
      }
      if (res == Impl::SemanticOutcome::Dispatched) {
        return json::Object{
            {"ok", true},
            {"delivery", "dispatched"},
            {"bounds_dip", bounds_json},
            {"action_point_dip", point_json},
        };
      }
      return Impl::act_err("dispatched", "os_action_failed", "No editable AT-SPI text interface found");
    }

    if (params.action == "key") {
      auto res = impl_->try_semantic_key(key_lower);
      if (res == Impl::SemanticOutcome::PasswordForbidden) {
        return Impl::act_err("not_dispatched", "password_field_forbidden", "Password fields cannot be targeted");
      }
      if (res == Impl::SemanticOutcome::Dispatched) {
        return json::Object{
            {"ok", true},
            {"delivery", "dispatched"},
            {"bounds_dip", bounds_json},
            {"action_point_dip", point_json},
        };
      }
      return Impl::act_err("dispatched", "os_action_failed",
                           "AT-SPI semantic key action unavailable without global key injection");
    }
  }

  // 语义 AT-SPI 操作（press / set_value）：天然后台 D-Bus 直达，不强求窗口处于前台，零鼠标与焦点干扰。
  auto it = impl_->current_snapshot->refs.find(params.ref);
  if (it == impl_->current_snapshot->refs.end()) {
    return Impl::act_err("not_dispatched", "control_rebuilt", "Control reference not found");
  }
  GObjPtr<AtspiAccessible> el = it->second.element;
  std::string expected_role = it->second.canonical_role;
  std::vector<std::string> allowed = it->second.allowed_actions;
  std::string expected_bus = it->second.dbus_name;
  std::string expected_path = it->second.object_path;

  if (expected_role == "password_field" || !el || has_atspi_state(el.get(), ATSPI_STATE_DEFUNCT)) {
    return Impl::act_err("not_dispatched",
                         expected_role == "password_field" ? "password_field_forbidden" : "control_rebuilt",
                         "Password or defunct control cannot be targeted");
  }
  if (get_dbus_unique_name(el.get()) != expected_bus || get_atspi_object_path(el.get()) != expected_path) {
    return Impl::act_err("not_dispatched", "control_rebuilt", "Control AT-SPI identity changed");
  }

  GError* err = nullptr;
  AtspiRole live_raw_role = atspi_accessible_get_role(el.get(), &err);
  if (err) {
    g_error_free(err);
    return Impl::act_err("not_dispatched", "control_rebuilt", "Failed to query live AT-SPI role");
  }
  if (live_raw_role == ATSPI_ROLE_PASSWORD_TEXT) {
    return Impl::act_err("not_dispatched", "password_field_forbidden", "Control is password field");
  }
  if (map_atspi_role(live_raw_role) != expected_role) {
    return Impl::act_err("not_dispatched", "control_rebuilt", "Control role changed before dispatch");
  }
  if (!has_atspi_state(el.get(), ATSPI_STATE_ENABLED) || !has_atspi_state(el.get(), ATSPI_STATE_SENSITIVE)) {
    return Impl::act_err("not_dispatched", "control_disabled", "Control is disabled");
  }

  if (params.action != "press" && params.action != "set_value") {
    return Impl::act_err("not_dispatched", "unsupported_action", "Unsupported action");
  }
  if (std::find(allowed.begin(), allowed.end(), params.action) == allowed.end()) {
    return Impl::act_err("not_dispatched", "action_not_allowed", "Control does not permit action");
  }
  if (params.action == "set_value" && !params.value.has_value()) {
    return Impl::act_err("not_dispatched", "missing_value", "set_value requires value string");
  }

  gint press_action_idx = -1;
  GObjPtr<AtspiAction> act_if;
  GObjPtr<AtspiEditableText> ed_if;

  if (params.action == "press") {
    act_if.reset(atspi_accessible_get_action_iface(el.get()));
    press_action_idx = find_matching_atspi_action_index(act_if.get(), false);
    if (!act_if || press_action_idx < 0) {
      return Impl::act_err("not_dispatched", "control_rebuilt", "Allowlisted press action unavailable");
    }
  } else {
    if (!has_atspi_state(el.get(), ATSPI_STATE_EDITABLE)) {
      return Impl::act_err("not_dispatched", "control_rebuilt", "Control is no longer editable");
    }
    ed_if.reset(atspi_accessible_get_editable_text_iface(el.get()));
    if (!ed_if) {
      return Impl::act_err("not_dispatched", "control_rebuilt", "EditableText interface unavailable");
    }
    if (params.expected_value.has_value()) {
      GObjPtr<AtspiText> txt(atspi_accessible_get_text_iface(el.get()));
      std::string cur_val;
      if (txt) {
        gint cnt = atspi_text_get_character_count(txt.get(), &err);
        if (err) {
          g_error_free(err);
          err = nullptr;
        } else if (cnt > 0) {
          cur_val = safe_atspi_string(atspi_text_get_text(txt.get(), 0, cnt, &err));
          if (err) {
            g_error_free(err);
            err = nullptr;
          }
        }
      }
      if (cur_val != *params.expected_value) {
        return Impl::act_err("not_dispatched", "value_changed_before_dispatch", "Control value changed before dispatch");
      }
    }
  }

  auto elem_bounds = read_atspi_bounds(el.get(), probe.session_type == "wayland");
  json::Value bounds_json = elem_bounds ? elem_bounds->to_json() : json::Value(nullptr);
  json::Value point_json = elem_bounds
                               ? protocol::PointDip{elem_bounds->x + elem_bounds->width / 2.0,
                                                    elem_bounds->y + elem_bounds->height / 2.0}
                                     .to_json()
                               : json::Value(nullptr);

  if (params.prepare_only) {
    return json::Object{
        {"ok", true},
        {"delivery", "not_dispatched"},
        {"bounds_dip", bounds_json},
        {"action_point_dip", point_json},
    };
  }

  if (deadline.expired()) {
    return Impl::act_err("not_dispatched", "deadline_exceeded", "Budget exhausted before dispatch");
  }

  if (auto gate = impl_->registry.try_enter_dispatch_point(params.request_id)) {
    return Impl::act_err("not_dispatched", gate->first, gate->second);
  }

  impl_->current_snapshot.reset();
  impl_->click_watcher.mark_synthetic_activity(180);

  gboolean ok = FALSE;
  if (params.action == "press") {
    ok = atspi_action_do_action(act_if.get(), press_action_idx, &err);
  } else {
    ok = atspi_editable_text_set_text_contents(ed_if.get(), params.value->c_str(), &err);
  }

  if (err) {
    g_error_free(err);
    impl_->registry.mark_unknown(params.request_id);
    return Impl::act_err("unknown", "post_dispatch_unknown", "AT-SPI D-Bus call failed after crossing dispatch point");
  }

  return json::Object{
      {"ok", ok == TRUE},
      {"delivery", "dispatched"},
      {"bounds_dip", bounds_json},
      {"action_point_dip", point_json},
  };
}

bool AtspiEngine::poll_window_state(const std::string& lease_id, json::Object& out_result,
                                    std::string& err_code, std::string& err_msg) {
  if (!impl_->bound || impl_->bound->lease_id != lease_id) {
    err_code = "invalid_lease";
    err_msg = "Lease is not bound";
    return false;
  }

  auto probe = probe_session_environment();
  if (probe.screen_locked) {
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
  }

  WindowVerifyInfo v_info{};
  std::string vc, vm;
  if (!impl_->verify_bound_window(probe, v_info, vc, vm)) {
    out_result = json::Object{
        {"alive", false},
        {"frontmost", false},
        {"bounds_dip", nullptr},
        {"screen_locked", false},
        {"user_intervened", true},
        {"intervention_reason", "window_closed"},
        {"is_minimized", false},
        {"occluded", true},
        {"human_click_hint_seq", 0},
        {"human_click_point_dip", nullptr},
    };
    return true;
  }

  impl_->click_watcher.update_geometry(v_info.bounds, !v_info.occluded && !v_info.minimized);
  const auto click_snap = impl_->click_watcher.snapshot();
  const json::Value hint_pt_val = click_snap.hint_point ? click_snap.hint_point->to_json() : json::Value(nullptr);
  const json::Value bounds_val = v_info.bounds ? v_info.bounds->to_json() : json::Value(nullptr);

  if (click_snap.takeover_triggered) {
    out_result = json::Object{
        {"alive", true},
        {"frontmost", v_info.frontmost},
        {"bounds_dip", bounds_val},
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
      {"bounds_dip", bounds_val},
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

json::Object AtspiEngine::release(const std::string& lease_id) {
  if (impl_->bound && (lease_id.empty() || impl_->bound->lease_id == lease_id)) {
    impl_->click_watcher.stop();
    impl_->bound.reset();
    impl_->current_snapshot.reset();
    impl_->registry.reset();
    impl_->flock_guard.release();
    return {{"released", true}};
  }
  if (!impl_->bound) {
    impl_->click_watcher.stop();
    impl_->flock_guard.release();
    return {{"released", true}};
  }
  return {{"released", false}};
}

void AtspiEngine::release_all() {
  impl_->release_all();
}

}  // namespace verdor::linux_helper
