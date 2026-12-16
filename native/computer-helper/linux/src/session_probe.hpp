#pragma once

#include <mutex>
#include <string>
#include <vector>

namespace verdor::linux_helper {

struct SessionProbeInfo {
  std::string session_type = "headless";  // "x11" | "wayland" | "headless"
  bool active_local_session = false;
  bool remote_session = false;
  bool screen_locked = false;
  bool x11_compositor_present = false;
  bool wayland_global_shortcuts_portal = false;
  bool wayland_screencast_portal = false;
  bool overlay_positioning = false;
  bool independent_stop_ready = false;
  std::vector<std::string> missing_requirements;
};

SessionProbeInfo probe_session_environment();

class GraphicalSessionFlock {
 public:
  ~GraphicalSessionFlock();

  bool acquire(const std::string& requested_path, std::string& err_code, std::string& err_msg);
  void release();

 private:
  std::mutex mu_;
  int fd_ = -1;
  std::string lock_path_;
};

}  // namespace verdor::linux_helper
