#include "atspi_engine.hpp"

#include <atspi/atspi.h>
#include <fcntl.h>
#include <gio/gio.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <cctype>
#include <cstdio>
#include <fstream>
#include <sstream>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "session_probe.hpp"

namespace verdor::linux_helper {

namespace {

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

std::string safe_atspi_string(gchar* raw) {
  if (!raw) return "";
  std::string out(raw);
  g_free(raw);
  return out;
}

bool has_atspi_state(AtspiAccessible* obj, AtspiStateType st) {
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
  if (wayland) {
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

std::string map_atspi_role(AtspiRole role) {
  switch (role) {
    case ATSPI_ROLE_PASSWORD_TEXT: return "password_field";
    case ATSPI_ROLE_PUSH_BUTTON:
    case ATSPI_ROLE_TOGGLE_BUTTON: return "button";
    case ATSPI_ROLE_TEXT:
    case ATSPI_ROLE_ENTRY: return "text_field";
    case ATSPI_ROLE_CHECK_BOX: return "checkbox";
    case ATSPI_ROLE_RADIO_BUTTON: return "radio";
    case ATSPI_ROLE_MENU_ITEM: return "menu_item";
    case ATSPI_ROLE_LINK: return "link";
    case ATSPI_ROLE_LABEL: return "static_text";
    case ATSPI_ROLE_COMBO_BOX: return "combo_box";
    case ATSPI_ROLE_PAGE_TAB: return "tab";
    case ATSPI_ROLE_FRAME:
    case ATSPI_ROLE_DIALOG:
    case ATSPI_ROLE_WINDOW: return "window";
    default: return "control";
  }
}

bool is_allowlisted_press_action_name(const std::string& name) {
  std::string l = to_lower(name);
  return l == "click" || l == "press" || l == "activate" || l == "jump";
}

bool is_pressable_role(const std::string& role) {
  return role == "button" || role == "checkbox" || role == "radio" || role == "menu_item" || role == "link" ||
         role == "tab";
}

struct SnapshotNodeEntry {
  std::string ref;
  AtspiAccessible* element = nullptr;
  std::string dbus_name;
  std::string object_path;
  std::string canonical_role;
  std::vector<std::string> allowed_actions;
  std::optional<std::string> baseline_value;
};

struct ActiveSnapshot {
  std::string snapshot_id;
  std::unordered_map<std::string, SnapshotNodeEntry> refs;
  std::vector<std::pair<AtspiAccessible*, std::string>> tracked_values;

  ~ActiveSnapshot() {
    for (auto& [k, entry] : refs) {
      if (entry.element) g_object_unref(entry.element);
    }
    for (auto& [el, _] : tracked_values) {
      if (el) g_object_unref(el);
    }
  }
  ActiveSnapshot() = default;
  ActiveSnapshot(const ActiveSnapshot&) = delete;
  ActiveSnapshot& operator=(const ActiveSnapshot&) = delete;
  ActiveSnapshot(ActiveSnapshot&& other) noexcept
      : snapshot_id(std::move(other.snapshot_id)),
        refs(std::move(other.refs)),
        tracked_values(std::move(other.tracked_values)) {
    other.refs.clear();
    other.tracked_values.clear();
  }
  ActiveSnapshot& operator=(ActiveSnapshot&& other) noexcept {
    if (this != &other) {
      for (auto& [k, entry] : refs) {
        if (entry.element) g_object_unref(entry.element);
      }
      for (auto& [el, _] : tracked_values) {
        if (el) g_object_unref(el);
      }
      snapshot_id = std::move(other.snapshot_id);
      refs = std::move(other.refs);
      tracked_values = std::move(other.tracked_values);
      other.refs.clear();
      other.tracked_values.clear();
    }
    return *this;
  }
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
  AtspiAccessible* window = nullptr;

  ~BoundWindowContext() {
    if (window) g_object_unref(window);
  }
  BoundWindowContext() = default;
  BoundWindowContext(const BoundWindowContext&) = delete;
  BoundWindowContext& operator=(const BoundWindowContext&) = delete;
  BoundWindowContext(BoundWindowContext&& other) noexcept
      : lease_id(std::move(other.lease_id)),
        fingerprint(std::move(other.fingerprint)),
        target_alias(std::move(other.target_alias)),
        app_name(std::move(other.app_name)),
        window_title(std::move(other.window_title)),
        pid(other.pid),
        launch_id(std::move(other.launch_id)),
        dbus_unique_name(std::move(other.dbus_unique_name)),
        object_path(std::move(other.object_path)),
        window(other.window) {
    other.window = nullptr;
  }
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

  AtspiAccessible* find_matching_window(pid_t target_pid, const std::string& bus_name, const std::string& obj_path) {
    if (!atspi_ready) return nullptr;
    AtspiAccessible* desktop = atspi_get_desktop(0);
    if (!desktop) return nullptr;

    GError* err = nullptr;
    gint app_count = atspi_accessible_get_child_count(desktop, &err);
    if (err) {
      g_error_free(err);
      err = nullptr;
    }

    AtspiAccessible* matched = nullptr;
    for (gint i = 0; i < app_count && !matched; ++i) {
      AtspiAccessible* app = atspi_accessible_get_child_at_index(desktop, i, &err);
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      if (!app) continue;

      gint app_pid = atspi_accessible_get_process_id(app, &err);
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      if (app_pid != target_pid) {
        g_object_unref(app);
        continue;
      }

      std::string app_bus = get_dbus_unique_name(app);
      if (app_bus != bus_name) {
        g_object_unref(app);
        continue;
      }

      gint win_count = atspi_accessible_get_child_count(app, &err);
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      for (gint w = 0; w < win_count; ++w) {
        AtspiAccessible* win = atspi_accessible_get_child_at_index(app, w, &err);
        if (err) {
          g_error_free(err);
          err = nullptr;
        }
        if (!win) continue;
        if (get_atspi_object_path(win) == obj_path && !has_atspi_state(win, ATSPI_STATE_DEFUNCT)) {
          matched = win;
          break;
        }
        g_object_unref(win);
      }
      g_object_unref(app);
    }

    g_object_unref(desktop);
    return matched;
  }

  bool verify_bound_window(const SessionProbeInfo& probe, std::optional<protocol::BoundsDip>& out_bounds,
                           bool& out_frontmost, std::string& err_code, std::string& err_msg) {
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
    if (has_atspi_state(bound->window, ATSPI_STATE_DEFUNCT)) {
      err_code = "target_lost";
      err_msg = "AT-SPI window became defunct";
      return false;
    }
    if (read_proc_starttime(bound->pid) != bound->launch_id) {
      err_code = "target_lost";
      err_msg = "Target process /proc starttime mismatch";
      return false;
    }
    if (get_dbus_unique_name(bound->window) != bound->dbus_unique_name ||
        get_atspi_object_path(bound->window) != bound->object_path) {
      err_code = "target_lost";
      err_msg = "Bound AT-SPI bus identity changed";
      return false;
    }

    AtspiAccessible* live = find_matching_window(bound->pid, bound->dbus_unique_name, bound->object_path);
    if (!live) {
      err_code = "target_lost";
      err_msg = "Bound window no longer present on AT-SPI bus";
      return false;
    }

    out_frontmost = has_atspi_state(live, ATSPI_STATE_ACTIVE);
    out_bounds = read_atspi_bounds(live, probe.session_type == "wayland");
    g_object_unref(live);
    return true;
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
      AtspiText* text_if = atspi_accessible_get_text_iface(el);
      if (text_if) {
        gint count = atspi_text_get_character_count(text_if, &err);
        if (err) {
          g_error_free(err);
          err = nullptr;
        } else if (count > 0) {
          std::string s = safe_atspi_string(atspi_text_get_text(text_if, 0, count, &err));
          if (err) {
            g_error_free(err);
            err = nullptr;
          } else if (!s.empty()) {
            val_opt = s;
          }
        }
        g_object_unref(text_if);
      }

      if (role == "text_field" && has_atspi_state(el, ATSPI_STATE_EDITABLE)) {
        AtspiEditableText* ed = atspi_accessible_get_editable_text_iface(el);
        if (ed) {
          actions.push_back("set_value");
          g_object_unref(ed);
        }
      }

      if (is_pressable_role(role)) {
        AtspiAction* act_if = atspi_accessible_get_action_iface(el);
        if (act_if) {
          gint n_act = atspi_action_get_n_actions(act_if, &err);
          if (err) {
            g_error_free(err);
            err = nullptr;
          }
          for (gint i = 0; i < n_act; ++i) {
            std::string aname = safe_atspi_string(atspi_action_get_action_name(act_if, i, &err));
            if (err) {
              g_error_free(err);
              err = nullptr;
            }
            if (is_allowlisted_press_action_name(aname)) {
              actions.push_back("press");
              break;
            }
          }
          g_object_unref(act_if);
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
      if (auto b = read_atspi_bounds(el, wayland)) {
        node_obj["bounds_dip"] = b->to_json();
      }
      nodes_arr.emplace_back(std::move(node_obj));

      SnapshotNodeEntry entry;
      entry.ref = ref;
      entry.element = ATSPI_ACCESSIBLE(g_object_ref(el));
      entry.dbus_name = get_dbus_unique_name(el);
      entry.object_path = get_atspi_object_path(el);
      entry.canonical_role = role;
      entry.allowed_actions = is_pw ? std::vector<std::string>{} : actions;
      entry.baseline_value = is_pw ? std::nullopt : val_opt;
      snap.refs.emplace(ref, std::move(entry));

      if (!is_pw && val_opt.has_value()) {
        snap.tracked_values.emplace_back(ATSPI_ACCESSIBLE(g_object_ref(el)), *val_opt);
      }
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
      AtspiAccessible* child = atspi_accessible_get_child_at_index(el, i, &err);
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      if (!child) continue;
      walk_atspi_tree(child, depth + 1, wayland, deadline, nodes_arr, snap, used_bytes, truncated, truncated_reason);
      g_object_unref(child);
    }
  }

  protocol::RequestRegistry& registry;
  pid_t self_pid = 0;
  pid_t parent_pid = 0;
  bool atspi_ready = false;
  GraphicalSessionFlock flock_guard;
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
    AtspiAccessible* desktop = atspi_get_desktop(0);
    if (desktop) {
      desktop_reachable = true;
      g_object_unref(desktop);
    }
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
      {"human_input_detection", semantic_ready},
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
  AtspiAccessible* desktop = atspi_get_desktop(0);
  if (!desktop) {
    err_code = "atspi_unavailable";
    err_msg = "Unable to connect to AT-SPI desktop";
    return false;
  }

  json::Array windows_arr;
  GError* err = nullptr;
  gint app_count = atspi_accessible_get_child_count(desktop, &err);
  if (err) {
    g_error_free(err);
    err = nullptr;
  }

  for (gint i = 0; i < app_count; ++i) {
    AtspiAccessible* app = atspi_accessible_get_child_at_index(desktop, i, &err);
    if (err) {
      g_error_free(err);
      err = nullptr;
    }
    if (!app) continue;

    pid_t pid = static_cast<pid_t>(atspi_accessible_get_process_id(app, &err));
    if (err) {
      g_error_free(err);
      err = nullptr;
    }
    if (pid <= 0 || pid == impl_->self_pid || pid == impl_->parent_pid) {
      g_object_unref(app);
      continue;
    }

    std::string app_name = safe_atspi_string(atspi_accessible_get_name(app, &err));
    if (err) {
      g_error_free(err);
      err = nullptr;
    }
    std::string proc_comm = read_proc_comm(pid);
    if (is_denied_linux_app(app_name, proc_comm)) {
      g_object_unref(app);
      continue;
    }

    std::string launch_id = read_proc_starttime(pid);
    std::string bus_name = get_dbus_unique_name(app);
    if (launch_id.empty() || bus_name.empty()) {
      g_object_unref(app);
      continue;
    }

    gint win_count = atspi_accessible_get_child_count(app, &err);
    if (err) {
      g_error_free(err);
      err = nullptr;
    }
    for (gint w = 0; w < win_count; ++w) {
      AtspiAccessible* win = atspi_accessible_get_child_at_index(app, w, &err);
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      if (!win) continue;

      if (has_atspi_state(win, ATSPI_STATE_DEFUNCT) || !has_atspi_state(win, ATSPI_STATE_VISIBLE)) {
        g_object_unref(win);
        continue;
      }

      std::string obj_path = get_atspi_object_path(win);
      if (obj_path.empty()) {
        g_object_unref(win);
        continue;
      }

      std::string title = safe_atspi_string(atspi_accessible_get_name(win, &err));
      if (err) {
        g_error_free(err);
        err = nullptr;
      }
      std::string fp = "linux:" + std::to_string(pid) + ":" + launch_id + ":" + bus_name + ":" + obj_path;
      auto bounds = read_atspi_bounds(win, probe.session_type == "wayland");
      bool focused = has_atspi_state(win, ATSPI_STATE_ACTIVE);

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
          {"occluded", false},
      };
      windows_arr.emplace_back(std::move(w_obj));
      g_object_unref(win);
    }
    g_object_unref(app);
  }

  g_object_unref(desktop);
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

  AtspiAccessible* win = impl_->find_matching_window(pid, bus_name, obj_path);
  if (!win) {
    err_code = "window_not_found";
    err_msg = "Exact AT-SPI window object not found";
    return false;
  }

  GError* err = nullptr;
  AtspiAccessible* app = atspi_accessible_get_application(win, &err);
  if (err) {
    g_error_free(err);
    err = nullptr;
  }
  std::string app_name = app ? safe_atspi_string(atspi_accessible_get_name(app, &err)) : proc_comm;
  if (err) {
    g_error_free(err);
    err = nullptr;
  }
  if (app) g_object_unref(app);

  if (is_denied_linux_app(app_name, proc_comm)) {
    g_object_unref(win);
    err_code = "denied_target";
    err_msg = "Target application is excluded by policy";
    return false;
  }

  if (!impl_->flock_guard.acquire(lock_path, err_code, err_msg)) {
    g_object_unref(win);
    return false;
  }

  std::string title = safe_atspi_string(atspi_accessible_get_name(win, &err));
  if (err) g_error_free(err);
  auto bounds = read_atspi_bounds(win, probe.session_type == "wayland");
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
  ctx.window = win;
  impl_->bound = std::move(ctx);
  impl_->current_snapshot.reset();
  impl_->registry.reset();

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
  std::optional<protocol::BoundsDip> bounds;
  bool frontmost = false;
  if (!impl_->verify_bound_window(probe, bounds, frontmost, err_code, err_msg)) {
    return false;
  }

  std::string snapshot_id = generate_opaque_ref("snap");
  if (bounds_only) {
    out_result = json::Object{
        {"snapshot_id", snapshot_id},
        {"target_alive", true},
        {"frontmost", frontmost},
        {"bounds_dip", bounds ? bounds->to_json() : json::Value(nullptr)},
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

  impl_->walk_atspi_tree(impl_->bound->window, 0, probe.session_type == "wayland", deadline,
                         nodes_arr, snap, used_bytes, truncated, truncated_reason);
  impl_->current_snapshot = std::move(snap);

  out_result = json::Object{
      {"snapshot_id", snapshot_id},
      {"target_alive", true},
      {"frontmost", frontmost},
      {"bounds_dip", bounds ? bounds->to_json() : json::Value(nullptr)},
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

json::Object AtspiEngine::act(const std::string& lease_id, const std::string& request_id, const std::string& snapshot_id,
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

  auto probe = probe_session_environment();
  if (!probe.independent_stop_ready) {
    return Impl::act_err("not_dispatched", "independent_stop_required", "Independent stop entry unavailable");
  }

  std::optional<protocol::BoundsDip> win_bounds;
  bool frontmost = false;
  std::string ec, em;
  if (!impl_->verify_bound_window(probe, win_bounds, frontmost, ec, em)) {
    return Impl::act_err("not_dispatched", ec, em);
  }
  if (!frontmost) {
    return Impl::act_err("not_dispatched", "window_not_frontmost", "Bound window is not active");
  }

  if (!impl_->current_snapshot || impl_->current_snapshot->snapshot_id != snapshot_id) {
    return Impl::act_err("not_dispatched", "stale_snapshot", "Snapshot is stale or superseded");
  }

  auto it = impl_->current_snapshot->refs.find(ref);
  if (it == impl_->current_snapshot->refs.end()) {
    return Impl::act_err("not_dispatched", "control_rebuilt", "Control reference not found");
  }
  AtspiAccessible* el = ATSPI_ACCESSIBLE(g_object_ref(it->second.element));
  std::string expected_role = it->second.canonical_role;
  std::vector<std::string> allowed = it->second.allowed_actions;
  std::string expected_bus = it->second.dbus_name;
  std::string expected_path = it->second.object_path;

  auto cleanup_el = [&]() { g_object_unref(el); };

  if (expected_role == "password_field" || has_atspi_state(el, ATSPI_STATE_DEFUNCT)) {
    cleanup_el();
    return Impl::act_err("not_dispatched",
                         expected_role == "password_field" ? "password_field_forbidden" : "control_rebuilt",
                         "Password or defunct control cannot be targeted");
  }
  if (get_dbus_unique_name(el) != expected_bus || get_atspi_object_path(el) != expected_path) {
    cleanup_el();
    return Impl::act_err("not_dispatched", "control_rebuilt", "Control AT-SPI identity changed");
  }

  GError* err = nullptr;
  AtspiRole live_raw_role = atspi_accessible_get_role(el, &err);
  if (err) {
    g_error_free(err);
    err = nullptr;
    cleanup_el();
    return Impl::act_err("not_dispatched", "control_rebuilt", "Failed to query live AT-SPI role");
  }
  if (live_raw_role == ATSPI_ROLE_PASSWORD_TEXT) {
    cleanup_el();
    return Impl::act_err("not_dispatched", "password_field_forbidden", "Control is password field");
  }
  if (map_atspi_role(live_raw_role) != expected_role) {
    cleanup_el();
    return Impl::act_err("not_dispatched", "control_rebuilt", "Control role changed before dispatch");
  }
  if (!has_atspi_state(el, ATSPI_STATE_ENABLED) || !has_atspi_state(el, ATSPI_STATE_SENSITIVE)) {
    cleanup_el();
    return Impl::act_err("not_dispatched", "control_disabled", "Control is disabled");
  }

  if (action != "press" && action != "set_value") {
    cleanup_el();
    return Impl::act_err("not_dispatched", "unsupported_action", "Unsupported action");
  }
  if (std::find(allowed.begin(), allowed.end(), action) == allowed.end()) {
    cleanup_el();
    return Impl::act_err("not_dispatched", "action_not_allowed", "Control does not permit action");
  }
  if (action == "set_value" && !value.has_value()) {
    cleanup_el();
    return Impl::act_err("not_dispatched", "missing_value", "set_value requires value string");
  }

  gint press_action_idx = -1;
  AtspiAction* act_if = nullptr;
  AtspiEditableText* ed_if = nullptr;

  if (action == "press") {
    act_if = atspi_accessible_get_action_iface(el);
    if (act_if) {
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
        if (is_allowlisted_press_action_name(aname)) {
          press_action_idx = i;
          break;
        }
      }
    }
    if (!act_if || press_action_idx < 0) {
      if (act_if) g_object_unref(act_if);
      cleanup_el();
      return Impl::act_err("not_dispatched", "control_rebuilt", "Allowlisted press action unavailable");
    }
  } else {
    if (!has_atspi_state(el, ATSPI_STATE_EDITABLE)) {
      cleanup_el();
      return Impl::act_err("not_dispatched", "control_rebuilt", "Control is no longer editable");
    }
    ed_if = atspi_accessible_get_editable_text_iface(el);
    if (!ed_if) {
      cleanup_el();
      return Impl::act_err("not_dispatched", "control_rebuilt", "EditableText interface unavailable");
    }
    if (expected_value.has_value()) {
      AtspiText* txt = atspi_accessible_get_text_iface(el);
      std::string cur_val;
      if (txt) {
        gint cnt = atspi_text_get_character_count(txt, &err);
        if (err) {
          g_error_free(err);
          err = nullptr;
        } else if (cnt > 0) {
          cur_val = safe_atspi_string(atspi_text_get_text(txt, 0, cnt, &err));
          if (err) {
            g_error_free(err);
            err = nullptr;
          }
        }
        g_object_unref(txt);
      }
      if (cur_val != *expected_value) {
        g_object_unref(ed_if);
        cleanup_el();
        return Impl::act_err("not_dispatched", "value_changed_before_dispatch", "Control value changed before dispatch");
      }
    }
  }

  auto elem_bounds = read_atspi_bounds(el, probe.session_type == "wayland");
  json::Value bounds_json = elem_bounds ? elem_bounds->to_json() : json::Value(nullptr);
  json::Value point_json = elem_bounds
                               ? protocol::PointDip{elem_bounds->x + elem_bounds->width / 2.0,
                                                    elem_bounds->y + elem_bounds->height / 2.0}
                                     .to_json()
                               : json::Value(nullptr);

  if (prepare_only) {
    if (act_if) g_object_unref(act_if);
    if (ed_if) g_object_unref(ed_if);
    cleanup_el();
    return json::Object{
        {"ok", true},
        {"delivery", "not_dispatched"},
        {"bounds_dip", bounds_json},
        {"action_point_dip", point_json},
    };
  }

  if (deadline.expired()) {
    if (act_if) g_object_unref(act_if);
    if (ed_if) g_object_unref(ed_if);
    cleanup_el();
    return Impl::act_err("not_dispatched", "deadline_exceeded", "Budget exhausted before dispatch");
  }

  if (auto gate = impl_->registry.try_enter_dispatch_point(request_id)) {
    if (act_if) g_object_unref(act_if);
    if (ed_if) g_object_unref(ed_if);
    cleanup_el();
    return Impl::act_err("not_dispatched", gate->first, gate->second);
  }

  impl_->current_snapshot.reset();

  gboolean ok = FALSE;
  if (action == "press") {
    ok = atspi_action_do_action(act_if, press_action_idx, &err);
    g_object_unref(act_if);
  } else {
    ok = atspi_editable_text_set_text_contents(ed_if, value->c_str(), &err);
    g_object_unref(ed_if);
  }
  cleanup_el();

  if (err) {
    g_error_free(err);
    impl_->registry.mark_unknown(request_id);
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
    };
    return true;
  }

  std::optional<protocol::BoundsDip> bounds;
  bool frontmost = false;
  std::string vc, vm;
  if (!impl_->verify_bound_window(probe, bounds, frontmost, vc, vm)) {
    out_result = json::Object{
        {"alive", false},
        {"frontmost", false},
        {"bounds_dip", nullptr},
        {"screen_locked", false},
        {"user_intervened", true},
        {"intervention_reason", "window_closed"},
    };
    return true;
  }

  if (!frontmost) {
    out_result = json::Object{
        {"alive", true},
        {"frontmost", false},
        {"bounds_dip", bounds ? bounds->to_json() : json::Value(nullptr)},
        {"screen_locked", false},
        {"user_intervened", true},
        {"intervention_reason", "focus_changed"},
    };
    return true;
  }

  if (impl_->current_snapshot) {
    for (const auto& [el, baseline] : impl_->current_snapshot->tracked_values) {
      AtspiText* txt = atspi_accessible_get_text_iface(el);
      if (!txt) continue;
      GError* err = nullptr;
      gint cnt = atspi_text_get_character_count(txt, &err);
      if (err) {
        g_error_free(err);
        g_object_unref(txt);
        continue;
      }
      std::string cur = cnt > 0 ? safe_atspi_string(atspi_text_get_text(txt, 0, cnt, &err)) : "";
      if (err) g_error_free(err);
      g_object_unref(txt);
      if (cur != baseline) {
        out_result = json::Object{
            {"alive", true},
            {"frontmost", true},
            {"bounds_dip", bounds ? bounds->to_json() : json::Value(nullptr)},
            {"screen_locked", false},
            {"user_intervened", true},
            {"intervention_reason", "value_modified_externally"},
        };
        return true;
      }
    }
  }

  out_result = json::Object{
      {"alive", true},
      {"frontmost", true},
      {"bounds_dip", bounds ? bounds->to_json() : json::Value(nullptr)},
      {"screen_locked", false},
      {"user_intervened", false},
      {"intervention_reason", ""},
  };
  return true;
}

json::Object AtspiEngine::release(const std::string& lease_id) {
  if (impl_->bound && (lease_id.empty() || impl_->bound->lease_id == lease_id)) {
    impl_->bound.reset();
    impl_->current_snapshot.reset();
    impl_->registry.reset();
    impl_->flock_guard.release();
    return {{"released", true}};
  }
  if (!impl_->bound) {
    impl_->flock_guard.release();
    return {{"released", true}};
  }
  return {{"released", false}};
}

void AtspiEngine::release_all() {
  impl_->release_all();
}

}  // namespace verdor::linux_helper
