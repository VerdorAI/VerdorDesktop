#include "session_probe.hpp"

#include <dlfcn.h>
#include <fcntl.h>
#include <gio/gio.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>

#include <cerrno>
#include <cstdlib>
#include <cstring>

namespace verdor::linux_helper {

namespace {

bool check_x11_compositor() {
  void* lib = dlopen("libX11.so.6", RTLD_LAZY);
  if (!lib) return false;

  using XOpenDisplayFn = void* (*)(const char*);
  using XCloseDisplayFn = int (*)(void*);
  using XInternAtomFn = unsigned long (*)(void*, const char*, int);
  using XGetSelectionOwnerFn = unsigned long (*)(void*, unsigned long);

  auto pOpen = reinterpret_cast<XOpenDisplayFn>(dlsym(lib, "XOpenDisplay"));
  auto pClose = reinterpret_cast<XCloseDisplayFn>(dlsym(lib, "XCloseDisplay"));
  auto pIntern = reinterpret_cast<XInternAtomFn>(dlsym(lib, "XInternAtom"));
  auto pOwner = reinterpret_cast<XGetSelectionOwnerFn>(dlsym(lib, "XGetSelectionOwner"));

  bool has_cm = false;
  if (pOpen && pClose && pIntern && pOwner) {
    void* dpy = pOpen(nullptr);
    if (dpy) {
      unsigned long atom = pIntern(dpy, "_NET_WM_CM_S0", 0);
      if (atom != 0) {
        unsigned long owner = pOwner(dpy, atom);
        has_cm = (owner != 0);
      }
      pClose(dpy);
    }
  }
  dlclose(lib);
  return has_cm;
}

void probe_logind_session(SessionProbeInfo& info) {
  GError* err = nullptr;
  GDBusConnection* sys_bus = g_bus_get_sync(G_BUS_TYPE_SYSTEM, nullptr, &err);
  if (!sys_bus) {
    if (err) g_error_free(err);
    // If systemd-logind is unavailable, fall back conservatively to local DISPLAY/WAYLAND check
    // while flagging logind_unverified.
    info.missing_requirements.push_back("logind_bus_unavailable");
    info.active_local_session = (info.session_type == "x11" || info.session_type == "wayland");
    return;
  }

  GVariant* sess_ret = g_dbus_connection_call_sync(
      sys_bus,
      "org.freedesktop.login1",
      "/org/freedesktop/login1",
      "org.freedesktop.login1.Manager",
      "GetSessionByPID",
      g_variant_new("(u)", static_cast<guint32>(getpid())),
      G_VARIANT_TYPE("(o)"),
      G_DBUS_CALL_FLAGS_NONE,
      1000,
      nullptr,
      &err);

  if (!sess_ret) {
    if (err) g_error_free(err);
    g_object_unref(sys_bus);
    info.missing_requirements.push_back("logind_session_not_found");
    info.active_local_session = false;
    return;
  }

  const gchar* obj_path = nullptr;
  g_variant_get(sess_ret, "(&o)", &obj_path);

  GVariant* props_ret = g_dbus_connection_call_sync(
      sys_bus,
      "org.freedesktop.login1",
      obj_path,
      "org.freedesktop.DBus.Properties",
      "GetAll",
      g_variant_new("(s)", "org.freedesktop.login1.Session"),
      G_VARIANT_TYPE("(a{sv})"),
      G_DBUS_CALL_FLAGS_NONE,
      1000,
      nullptr,
      &err);

  if (props_ret) {
    GVariant* dict = nullptr;
    g_variant_get(props_ret, "(@a{sv})", &dict);
    if (dict) {
      gboolean active = FALSE;
      gboolean remote = FALSE;
      gboolean locked_hint = FALSE;
      const gchar* logind_type = nullptr;
      g_variant_lookup(dict, "Active", "b", &active);
      g_variant_lookup(dict, "Remote", "b", &remote);
      g_variant_lookup(dict, "LockedHint", "b", &locked_hint);
      g_variant_lookup(dict, "Type", "&s", &logind_type);

      info.remote_session = (remote == TRUE);
      info.screen_locked = (locked_hint == TRUE);
      info.active_local_session = (active == TRUE) && !info.remote_session;
      if (logind_type && (std::strcmp(logind_type, "x11") == 0 || std::strcmp(logind_type, "wayland") == 0)) {
        info.session_type = logind_type;
      }
      g_variant_unref(dict);
    }
    g_variant_unref(props_ret);
  } else {
    if (err) g_error_free(err);
    info.missing_requirements.push_back("logind_properties_unavailable");
  }

  g_variant_unref(sess_ret);
  g_object_unref(sys_bus);
}

void probe_wayland_portals(SessionProbeInfo& info) {
  GError* err = nullptr;
  GDBusConnection* sess_bus = g_bus_get_sync(G_BUS_TYPE_SESSION, nullptr, &err);
  if (!sess_bus) {
    if (err) g_error_free(err);
    info.missing_requirements.push_back("session_dbus_unavailable");
    return;
  }

  GVariant* intro = g_dbus_connection_call_sync(
      sess_bus,
      "org.freedesktop.portal.Desktop",
      "/org/freedesktop/portal/desktop",
      "org.freedesktop.DBus.Introspectable",
      "Introspect",
      nullptr,
      G_VARIANT_TYPE("(s)"),
      G_DBUS_CALL_FLAGS_NONE,
      1000,
      nullptr,
      &err);

  if (intro) {
    const gchar* xml = nullptr;
    g_variant_get(intro, "(&s)", &xml);
    if (xml) {
      info.wayland_global_shortcuts_portal =
          (std::strstr(xml, "org.freedesktop.portal.GlobalShortcuts") != nullptr);
      info.wayland_screencast_portal =
          (std::strstr(xml, "org.freedesktop.portal.ScreenCast") != nullptr);
    }
    g_variant_unref(intro);
  } else {
    if (err) g_error_free(err);
  }

  g_object_unref(sess_bus);
}

std::string default_linux_lock_path() {
  const char* xdg_rt = std::getenv("XDG_RUNTIME_DIR");
  if (xdg_rt && *xdg_rt) {
    return std::string(xdg_rt) + "/verdor-computer-helper/session.lock";
  }
  return "/tmp/verdor-computer-helper-" + std::to_string(static_cast<unsigned long>(getuid())) + "/session.lock";
}

}  // namespace

SessionProbeInfo probe_session_environment() {
  SessionProbeInfo info;

  const char* wayland_dpy = std::getenv("WAYLAND_DISPLAY");
  const char* xdg_type = std::getenv("XDG_SESSION_TYPE");
  const char* x11_dpy = std::getenv("DISPLAY");

  if ((wayland_dpy && *wayland_dpy) || (xdg_type && std::strcmp(xdg_type, "wayland") == 0)) {
    info.session_type = "wayland";
  } else if ((x11_dpy && *x11_dpy) || (xdg_type && std::strcmp(xdg_type, "x11") == 0)) {
    info.session_type = "x11";
  } else {
    info.session_type = "headless";
  }

  probe_logind_session(info);

  if (info.remote_session) {
    info.missing_requirements.push_back("remote_session_rejected");
  }
  if (!info.active_local_session) {
    info.missing_requirements.push_back("active_local_graphical_session");
  }
  if (info.screen_locked) {
    info.missing_requirements.push_back("screen_locked");
  }

  if (info.session_type == "x11") {
    info.x11_compositor_present = check_x11_compositor();
    info.overlay_positioning = info.active_local_session && !info.screen_locked && info.x11_compositor_present;
    info.independent_stop_ready = info.active_local_session && !info.screen_locked;
    if (!info.x11_compositor_present) {
      info.missing_requirements.push_back("x11_compositor_missing");
    }
  } else if (info.session_type == "wayland") {
    probe_wayland_portals(info);
    // Native Wayland does not guarantee arbitrary global window positioning for overlay frames.
    info.overlay_positioning = false;
    info.missing_requirements.push_back("wayland_window_bounds_unavailable");
    info.independent_stop_ready = info.active_local_session && !info.screen_locked;
    if (!info.wayland_global_shortcuts_portal) {
      info.missing_requirements.push_back("wayland_global_shortcuts_portal_missing");
    }
    if (!info.wayland_screencast_portal) {
      info.missing_requirements.push_back("wayland_screencast_portal_missing");
    }
  } else {
    info.overlay_positioning = false;
    info.independent_stop_ready = false;
  }

  return info;
}

GraphicalSessionFlock::~GraphicalSessionFlock() {
  release();
}

bool GraphicalSessionFlock::acquire(const std::string& requested_path, std::string& err_code, std::string& err_msg) {
  std::lock_guard<std::mutex> lock(mu_);
  std::string target = requested_path.empty() ? default_linux_lock_path() : requested_path;

  if (fd_ >= 0) {
    if (lock_path_ == target) return true;
    flock(fd_, LOCK_UN);
    close(fd_);
    fd_ = -1;
    lock_path_.clear();
  }

  size_t slash = target.find_last_of('/');
  if (slash != std::string::npos && slash > 0) {
    std::string dir = target.substr(0, slash);
    struct stat st{};
    if (lstat(dir.c_str(), &st) != 0) {
      if (mkdir(dir.c_str(), 0700) != 0 && errno != EEXIST) {
        err_code = "lock_io_failed";
        err_msg = "Failed to create lock directory";
        return false;
      }
      chmod(dir.c_str(), 0700);
    } else {
      if (S_ISLNK(st.st_mode) || !S_ISDIR(st.st_mode)) {
        err_code = "invalid_lock_path";
        err_msg = "Lock directory must be a non-symlink directory";
        return false;
      }
      if (st.st_uid == getuid() && (st.st_mode & 0077) != 0) {
        chmod(dir.c_str(), 0700);
      }
    }
  }

  int fd = open(target.c_str(), O_CREAT | O_RDWR | O_NOFOLLOW | O_CLOEXEC, 0600);
  if (fd < 0) {
    err_code = (errno == ELOOP) ? "invalid_lock_path" : "lock_io_failed";
    err_msg = (errno == ELOOP) ? "Refusing symlink lock file" : "Failed to open session lock file";
    return false;
  }
  fchmod(fd, 0600);

  if (flock(fd, LOCK_EX | LOCK_NB) != 0) {
    int e = errno;
    close(fd);
    err_code = (e == EWOULDBLOCK || e == EAGAIN) ? "lock_busy" : "lock_io_failed";
    err_msg = (e == EWOULDBLOCK || e == EAGAIN)
                  ? "Another Computer Use lease holds the graphical session lock"
                  : "flock failed on session lock";
    return false;
  }

  fd_ = fd;
  lock_path_ = target;
  return true;
}

void GraphicalSessionFlock::release() {
  std::lock_guard<std::mutex> lock(mu_);
  if (fd_ >= 0) {
    flock(fd_, LOCK_UN);
    close(fd_);
    fd_ = -1;
    lock_path_.clear();
  }
}

}  // namespace verdor::linux_helper
