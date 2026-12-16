#pragma once

#include <chrono>
#include <cstdint>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

#include "json_codec.hpp"

namespace verdor::protocol {

constexpr int kProtocolVersion = 1;
constexpr const char* kHelperVersion = "0.1.0";
constexpr size_t kMaxObserveNodes = 320;
constexpr int kMaxObserveDepth = 18;
constexpr size_t kMaxObserveTextBytes = 65536;
constexpr size_t kMaxObserveImageBytes = 1048576;
constexpr int kMaxOsCallMs = 5000;
constexpr uintptr_t kVerdorSyntheticExtraInfo = static_cast<uintptr_t>(0x56455244UL);

struct BoundsDip {
  double x = 0.0;
  double y = 0.0;
  double width = 0.0;
  double height = 0.0;

  json::Value to_json() const {
    return json::Object{
        {"x", x},
        {"y", y},
        {"width", width},
        {"height", height},
    };
  }
};

struct PointDip {
  double x = 0.0;
  double y = 0.0;

  json::Value to_json() const {
    return json::Object{
        {"x", x},
        {"y", y},
    };
  }
};

struct ActParams {
  std::string lease_id;
  std::string request_id;
  std::string snapshot_id;
  std::string ref;
  std::string action;
  std::optional<std::string> value;
  std::optional<std::string> expected_value;
  std::optional<double> ratio_x;
  std::optional<double> ratio_y;
  std::optional<std::string> button;
  std::optional<int> clicks;
  std::optional<std::string> key;
  std::optional<int> delta_x;
  std::optional<int> delta_y;
  bool prepare_only = false;
};

class MonotonicDeadline {
 public:
  explicit MonotonicDeadline(int64_t remaining_ms)
      : start_(std::chrono::steady_clock::now()),
        budget_ms_(remaining_ms > 0 ? remaining_ms : 0) {}

  int64_t remaining_ms() const {
    auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
                       std::chrono::steady_clock::now() - start_)
                       .count();
    return elapsed >= budget_ms_ ? 0 : (budget_ms_ - elapsed);
  }

  bool expired() const { return remaining_ms() <= 0; }

  int os_timeout_ms() const {
    int64_t rem = remaining_ms();
    if (rem <= 0) return 1;
    return static_cast<int>(rem > kMaxOsCallMs ? kMaxOsCallMs : rem);
  }

 private:
  std::chrono::steady_clock::time_point start_;
  int64_t budget_ms_;
};

enum class RequestState {
  CancelledPreDispatch,
  Dispatched,
  Unknown
};

class RequestRegistry {
 public:
  void abort_all() {
    std::lock_guard<std::mutex> lock(mu_);
    aborted_ = true;
  }

  void reset() {
    std::lock_guard<std::mutex> lock(mu_);
    states_.clear();
  }

  json::Object cancel(const std::string& request_id) {
    std::lock_guard<std::mutex> lock(mu_);
    auto it = states_.find(request_id);
    if (it != states_.end()) {
      if (it->second == RequestState::Dispatched) {
        return {{"request_id", request_id}, {"cancelled", false}, {"delivery", "dispatched"}};
      }
      if (it->second == RequestState::Unknown) {
        return {{"request_id", request_id}, {"cancelled", false}, {"delivery", "unknown"}};
      }
      return {{"request_id", request_id}, {"cancelled", true}, {"delivery", "not_dispatched"}};
    }
    states_[request_id] = RequestState::CancelledPreDispatch;
    return {{"request_id", request_id}, {"cancelled", true}, {"delivery", "not_dispatched"}};
  }

  std::optional<std::pair<std::string, std::string>> check_pre_dispatch(const std::string& request_id) {
    std::lock_guard<std::mutex> lock(mu_);
    if (aborted_) {
      return std::make_pair(std::string("helper_aborted"), std::string("Helper session is shutting down"));
    }
    auto it = states_.find(request_id);
    if (it != states_.end()) {
      if (it->second == RequestState::CancelledPreDispatch) {
        return std::make_pair(std::string("cancelled"), std::string("Request was cancelled before dispatch"));
      }
      return std::make_pair(std::string("duplicate_request"), std::string("Request ID already consumed"));
    }
    return std::nullopt;
  }

  std::optional<std::pair<std::string, std::string>> try_enter_dispatch_point(const std::string& request_id) {
    std::lock_guard<std::mutex> lock(mu_);
    if (aborted_) {
      return std::make_pair(std::string("helper_aborted"), std::string("Helper aborted before dispatch"));
    }
    auto it = states_.find(request_id);
    if (it != states_.end()) {
      if (it->second == RequestState::CancelledPreDispatch) {
        return std::make_pair(std::string("cancelled"), std::string("Request cancelled before dispatch"));
      }
      return std::make_pair(std::string("duplicate_request"), std::string("Request ID already consumed"));
    }
    states_[request_id] = RequestState::Dispatched;
    return std::nullopt;
  }

  void mark_unknown(const std::string& request_id) {
    std::lock_guard<std::mutex> lock(mu_);
    states_[request_id] = RequestState::Unknown;
  }

 private:
  std::mutex mu_;
  std::unordered_map<std::string, RequestState> states_;
  bool aborted_ = false;
};

inline void write_response(std::mutex& out_mu, const std::string& id, json::Value result) {
  json::Object env{
      {"id", id},
      {"ok", true},
      {"result", std::move(result)},
  };
  std::string line = json::stringify(json::Value(std::move(env)));
  line.push_back('\n');
  std::lock_guard<std::mutex> lock(out_mu);
  std::fwrite(line.data(), 1, line.size(), stdout);
  std::fflush(stdout);
}

inline void write_error(std::mutex& out_mu, const std::string& id, const std::string& code, const std::string& message) {
  json::Object err{{"code", code}, {"message", message}};
  json::Object env{
      {"id", id},
      {"ok", false},
      {"error", std::move(err)},
  };
  std::string line = json::stringify(json::Value(std::move(env)));
  line.push_back('\n');
  std::lock_guard<std::mutex> lock(out_mu);
  std::fwrite(line.data(), 1, line.size(), stdout);
  std::fflush(stdout);
}

inline void log_stderr(const std::string& msg) {
  std::fprintf(stderr, "[verdor-computer-helper] %s\n", msg.c_str());
  std::fflush(stderr);
}

}  // namespace verdor::protocol
