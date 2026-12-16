#include <windows.h>

#include <condition_variable>
#include <deque>
#include <iostream>
#include <mutex>
#include <optional>
#include <string>
#include <thread>

#include "json_codec.hpp"
#include "protocol.hpp"
#include "uia_engine.hpp"

int main() {
  verdor::protocol::RequestRegistry registry;
  std::mutex out_mu;
  std::mutex queue_mu;
  std::condition_variable queue_cv;
  std::deque<verdor::json::Value> queue;
  bool eof_or_shutdown = false;

  // Worker thread handles UIA COM calls serially; reader thread stays responsive for cancel/EOF.
  std::thread worker([&]() {
    verdor::win::UIAEngine engine(registry);
    while (true) {
      verdor::json::Value req_val;
      {
        std::unique_lock<std::mutex> lock(queue_mu);
        queue_cv.wait(lock, [&]() { return !queue.empty() || eof_or_shutdown; });
        if (eof_or_shutdown && queue.empty()) {
          engine.release_all();
          return;
        }
        req_val = std::move(queue.front());
        queue.pop_front();
      }

      const std::string id = req_val.get("id") ? req_val.get("id")->as_string() : "";
      const std::string method = req_val.get("method") ? req_val.get("method")->as_string() : "";
      const int64_t rem_ms = req_val.get("remaining_ms") ? req_val.get("remaining_ms")->as_int(5000) : 5000;
      const verdor::json::Value* params_val = req_val.get("params");
      verdor::protocol::MonotonicDeadline deadline(rem_ms);

      auto param_str = [&](const char* k) -> std::string {
        if (!params_val) return "";
        const auto* v = params_val->get(k);
        return (v && v->is_string()) ? v->as_string() : "";
      };

      if (method == "handshake") {
        verdor::protocol::write_response(out_mu, id, verdor::json::Value(engine.handshake()));
      } else if (method == "list_windows") {
        verdor::json::Object res;
        std::string ec, em;
        if (engine.list_windows(res, ec, em)) {
          verdor::protocol::write_response(out_mu, id, verdor::json::Value(std::move(res)));
        } else {
          verdor::protocol::write_error(out_mu, id, ec, em);
        }
      } else if (method == "bind_window") {
        std::string fp = param_str("fingerprint");
        std::string lease_id = param_str("lease_id");
        std::string lock_path = param_str("local_lock_path");
        if (fp.empty() || lease_id.empty()) {
          verdor::protocol::write_error(out_mu, id, "invalid_params", "bind_window requires fingerprint and lease_id");
          continue;
        }
        verdor::json::Object res;
        std::string ec, em;
        if (engine.bind_window(fp, lease_id, lock_path, res, ec, em)) {
          verdor::protocol::write_response(out_mu, id, verdor::json::Value(std::move(res)));
        } else {
          verdor::protocol::write_error(out_mu, id, ec, em);
        }
      } else if (method == "observe") {
        std::string lease_id = param_str("lease_id");
        if (lease_id.empty()) {
          verdor::protocol::write_error(out_mu, id, "invalid_params", "observe requires lease_id");
          continue;
        }
        bool include_img = params_val && params_val->get("include_image") ? params_val->get("include_image")->as_bool(false) : false;
        bool bounds_only = params_val && params_val->get("bounds_only") ? params_val->get("bounds_only")->as_bool(false) : false;
        verdor::json::Object res;
        std::string ec, em;
        if (engine.observe(lease_id, include_img, bounds_only, deadline, res, ec, em)) {
          verdor::protocol::write_response(out_mu, id, verdor::json::Value(std::move(res)));
        } else {
          verdor::protocol::write_error(out_mu, id, ec, em);
        }
      } else if (method == "act") {
        std::string lease_id = param_str("lease_id");
        std::string request_id = param_str("request_id");
        std::string snapshot_id = param_str("snapshot_id");
        std::string ref = param_str("ref");
        std::string action = param_str("action");
        if (lease_id.empty() || request_id.empty() || snapshot_id.empty() || ref.empty() || action.empty()) {
          verdor::protocol::write_error(out_mu, id, "invalid_params", "act missing required parameters");
          continue;
        }
        std::optional<std::string> val_opt;
        if (params_val && params_val->get("value") && params_val->get("value")->is_string()) {
          val_opt = params_val->get("value")->as_string();
        }
        std::optional<std::string> exp_opt;
        if (params_val && params_val->get("expected_value") && params_val->get("expected_value")->is_string()) {
          exp_opt = params_val->get("expected_value")->as_string();
        }
        bool prepare_only = params_val && params_val->get("prepare_only") ? params_val->get("prepare_only")->as_bool(false) : false;
        auto res = engine.act(lease_id, request_id, snapshot_id, ref, action, val_opt, exp_opt, prepare_only, deadline);
        verdor::protocol::write_response(out_mu, id, verdor::json::Value(std::move(res)));
      } else if (method == "poll_window_state") {
        std::string lease_id = param_str("lease_id");
        if (lease_id.empty()) {
          verdor::protocol::write_error(out_mu, id, "invalid_params", "poll_window_state requires lease_id");
          continue;
        }
        verdor::json::Object res;
        std::string ec, em;
        if (engine.poll_window_state(lease_id, res, ec, em)) {
          verdor::protocol::write_response(out_mu, id, verdor::json::Value(std::move(res)));
        } else {
          verdor::protocol::write_error(out_mu, id, ec, em);
        }
      } else if (method == "release") {
        std::string lease_id = param_str("lease_id");
        verdor::protocol::write_response(out_mu, id, verdor::json::Value(engine.release(lease_id)));
      } else {
        verdor::protocol::write_error(out_mu, id, "method_not_found", "Unknown RPC method");
      }
    }
  });

  std::string line;
  while (std::getline(std::cin, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    bool blank = true;
    for (char c : line) {
      if (c != ' ' && c != '\t') {
        blank = false;
        break;
      }
    }
    if (blank) continue;

    verdor::json::Value parsed;
    try {
      parsed = verdor::json::parse(line);
    } catch (...) {
      verdor::protocol::write_error(out_mu, "", "invalid_request", "Malformed NDJSON line");
      continue;
    }

    const std::string id = parsed.get("id") ? parsed.get("id")->as_string() : "";
    const std::string method = parsed.get("method") ? parsed.get("method")->as_string() : "";
    if (id.empty() || method.empty()) {
      verdor::protocol::write_error(out_mu, id, "invalid_request", "Missing id or method");
      continue;
    }

    if (method == "cancel") {
      const auto* params = parsed.get("params");
      std::string target_req = (params && params->get("request_id")) ? params->get("request_id")->as_string() : "";
      if (target_req.empty()) {
        verdor::protocol::write_error(out_mu, id, "invalid_params", "cancel requires request_id");
        continue;
      }
      auto res = registry.cancel(target_req);
      verdor::protocol::write_response(out_mu, id, verdor::json::Value(std::move(res)));
      continue;
    }

    if (method == "shutdown") {
      registry.abort_all();
      {
        std::lock_guard<std::mutex> lock(queue_mu);
        eof_or_shutdown = true;
        queue.clear();
      }
      queue_cv.notify_all();
      worker.join();
      verdor::protocol::write_response(out_mu, id, verdor::json::Value(verdor::json::Object{{"shutting_down", true}}));
      return 0;
    }

    {
      std::lock_guard<std::mutex> lock(queue_mu);
      queue.push_back(std::move(parsed));
    }
    queue_cv.notify_one();
  }

  // stdin EOF: abort un-dispatched requests, release locks, exit 0
  registry.abort_all();
  {
    std::lock_guard<std::mutex> lock(queue_mu);
    eof_or_shutdown = true;
    queue.clear();
  }
  queue_cv.notify_all();
  worker.join();
  verdor::protocol::log_stderr("stdin EOF received; released locks and exiting cleanly");
  return 0;
}
