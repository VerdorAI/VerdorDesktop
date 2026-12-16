#pragma once

#include <memory>
#include <optional>
#include <string>

#include "json_codec.hpp"
#include "protocol.hpp"

namespace verdor::linux_helper {

class AtspiEngine {
 public:
  explicit AtspiEngine(protocol::RequestRegistry& registry);
  ~AtspiEngine();

  json::Object handshake() const;
  bool list_windows(json::Object& out_result, std::string& err_code, std::string& err_msg);
  bool bind_window(const std::string& fingerprint, const std::string& lease_id, const std::string& lock_path,
                   json::Object& out_result, std::string& err_code, std::string& err_msg);
  bool observe(const std::string& lease_id, bool include_image, bool bounds_only,
               const protocol::MonotonicDeadline& deadline, json::Object& out_result,
               std::string& err_code, std::string& err_msg);
  json::Object act(const std::string& lease_id, const std::string& request_id, const std::string& snapshot_id,
                   const std::string& ref, const std::string& action, const std::optional<std::string>& value,
                   const std::optional<std::string>& expected_value, bool prepare_only,
                   const protocol::MonotonicDeadline& deadline);
  bool poll_window_state(const std::string& lease_id, json::Object& out_result,
                         std::string& err_code, std::string& err_msg);
  json::Object release(const std::string& lease_id);
  void release_all();

 private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

}  // namespace verdor::linux_helper
