#pragma once

#include <cctype>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <map>
#include <stdexcept>
#include <string>
#include <variant>
#include <vector>

namespace verdor::json {

struct Value;
using Object = std::map<std::string, Value>;
using Array = std::vector<Value>;

struct Value {
  using Storage = std::variant<std::nullptr_t, bool, int64_t, double, std::string, Array, Object>;
  Storage data{nullptr};

  Value() = default;
  Value(std::nullptr_t) : data(nullptr) {}
  Value(bool b) : data(b) {}
  Value(int i) : data(static_cast<int64_t>(i)) {}
  Value(int64_t i) : data(i) {}
  Value(double d) : data(d) {}
  Value(const char* s) : data(std::string(s ? s : "")) {}
  Value(std::string s) : data(std::move(s)) {}
  Value(Array a) : data(std::move(a)) {}
  Value(Object o) : data(std::move(o)) {}

  bool is_null() const { return std::holds_alternative<std::nullptr_t>(data); }
  bool is_bool() const { return std::holds_alternative<bool>(data); }
  bool is_int() const { return std::holds_alternative<int64_t>(data); }
  bool is_double() const { return std::holds_alternative<double>(data); }
  bool is_number() const { return is_int() || is_double(); }
  bool is_string() const { return std::holds_alternative<std::string>(data); }
  bool is_array() const { return std::holds_alternative<Array>(data); }
  bool is_object() const { return std::holds_alternative<Object>(data); }

  bool as_bool(bool fallback = false) const {
    return is_bool() ? std::get<bool>(data) : fallback;
  }

  int64_t as_int(int64_t fallback = 0) const {
    if (is_int()) return std::get<int64_t>(data);
    if (is_double()) return static_cast<int64_t>(std::get<double>(data));
    return fallback;
  }

  double as_double(double fallback = 0.0) const {
    if (is_double()) return std::get<double>(data);
    if (is_int()) return static_cast<double>(std::get<int64_t>(data));
    return fallback;
  }

  const std::string& as_string() const {
    static const std::string empty;
    return is_string() ? std::get<std::string>(data) : empty;
  }

  const Array& as_array() const {
    static const Array empty;
    return is_array() ? std::get<Array>(data) : empty;
  }

  const Object& as_object() const {
    static const Object empty;
    return is_object() ? std::get<Object>(data) : empty;
  }

  const Value* get(const std::string& key) const {
    if (!is_object()) return nullptr;
    const auto& obj = std::get<Object>(data);
    auto it = obj.find(key);
    return it == obj.end() ? nullptr : &it->second;
  }
};

class Parser {
 public:
  explicit Parser(const std::string& src) : src_(src), pos_(0) {}

  Value parse() {
    skip_ws();
    Value v = parse_value();
    skip_ws();
    if (pos_ != src_.size()) {
      throw std::runtime_error("Trailing characters in JSON");
    }
    return v;
  }

 private:
  const std::string& src_;
  size_t pos_;

  void skip_ws() {
    while (pos_ < src_.size() &&
           (src_[pos_] == ' ' || src_[pos_] == '\t' || src_[pos_] == '\r' || src_[pos_] == '\n')) {
      ++pos_;
    }
  }

  char peek() const {
    if (pos_ >= src_.size()) throw std::runtime_error("Unexpected end of JSON");
    return src_[pos_];
  }

  char consume() {
    char c = peek();
    ++pos_;
    return c;
  }

  Value parse_value() {
    skip_ws();
    char c = peek();
    if (c == '{') return parse_object();
    if (c == '[') return parse_array();
    if (c == '"') return Value(parse_string());
    if (c == 't') return parse_literal("true", Value(true));
    if (c == 'f') return parse_literal("false", Value(false));
    if (c == 'n') return parse_literal("null", Value(nullptr));
    if (c == '-' || (c >= '0' && c <= '9')) return parse_number();
    throw std::runtime_error("Unexpected token in JSON");
  }

  Value parse_literal(const char* lit, Value val) {
    for (const char* p = lit; *p; ++p) {
      if (pos_ >= src_.size() || src_[pos_] != *p) {
        throw std::runtime_error("Invalid JSON literal");
      }
      ++pos_;
    }
    return val;
  }

  static void append_utf8(std::string& out, uint32_t cp) {
    if (cp <= 0x7F) {
      out.push_back(static_cast<char>(cp));
    } else if (cp <= 0x7FF) {
      out.push_back(static_cast<char>(0xC0 | ((cp >> 6) & 0x1F)));
      out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    } else if (cp <= 0xFFFF) {
      out.push_back(static_cast<char>(0xE0 | ((cp >> 12) & 0x0F)));
      out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
      out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    } else {
      out.push_back(static_cast<char>(0xF0 | ((cp >> 18) & 0x07)));
      out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
      out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
      out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    }
  }

  uint32_t parse_hex4() {
    if (pos_ + 4 > src_.size()) throw std::runtime_error("Truncated unicode escape");
    uint32_t v = 0;
    for (int i = 0; i < 4; ++i) {
      char c = src_[pos_++];
      v <<= 4;
      if (c >= '0' && c <= '9') v |= static_cast<uint32_t>(c - '0');
      else if (c >= 'a' && c <= 'f') v |= static_cast<uint32_t>(c - 'a' + 10);
      else if (c >= 'A' && c <= 'F') v |= static_cast<uint32_t>(c - 'A' + 10);
      else throw std::runtime_error("Invalid hex digit");
    }
    return v;
  }

  std::string parse_string() {
    if (consume() != '"') throw std::runtime_error("Expected '\"'");
    std::string out;
    while (pos_ < src_.size()) {
      char c = consume();
      if (c == '"') return out;
      if (c == '\\') {
        char esc = consume();
        switch (esc) {
          case '"': out.push_back('"'); break;
          case '\\': out.push_back('\\'); break;
          case '/': out.push_back('/'); break;
          case 'b': out.push_back('\b'); break;
          case 'f': out.push_back('\f'); break;
          case 'n': out.push_back('\n'); break;
          case 'r': out.push_back('\r'); break;
          case 't': out.push_back('\t'); break;
          case 'u': {
            uint32_t cp = parse_hex4();
            if (cp >= 0xD800 && cp <= 0xDBFF) {
              if (pos_ + 2 <= src_.size() && src_[pos_] == '\\' && src_[pos_ + 1] == 'u') {
                pos_ += 2;
                uint32_t low = parse_hex4();
                if (low >= 0xDC00 && low <= 0xDFFF) {
                  cp = 0x10000 + (((cp - 0xD800) << 10) | (low - 0xDC00));
                }
              }
            }
            append_utf8(out, cp);
            break;
          }
          default: throw std::runtime_error("Invalid escape");
        }
      } else {
        out.push_back(c);
      }
    }
    throw std::runtime_error("Unterminated JSON string");
  }

  Value parse_number() {
    size_t start = pos_;
    if (src_[pos_] == '-') ++pos_;
    while (pos_ < src_.size() && std::isdigit(static_cast<unsigned char>(src_[pos_]))) ++pos_;
    bool is_float = false;
    if (pos_ < src_.size() && src_[pos_] == '.') {
      is_float = true;
      ++pos_;
      while (pos_ < src_.size() && std::isdigit(static_cast<unsigned char>(src_[pos_]))) ++pos_;
    }
    if (pos_ < src_.size() && (src_[pos_] == 'e' || src_[pos_] == 'E')) {
      is_float = true;
      ++pos_;
      if (pos_ < src_.size() && (src_[pos_] == '+' || src_[pos_] == '-')) ++pos_;
      while (pos_ < src_.size() && std::isdigit(static_cast<unsigned char>(src_[pos_]))) ++pos_;
    }
    std::string token = src_.substr(start, pos_ - start);
    if (is_float) {
      return Value(std::strtod(token.c_str(), nullptr));
    }
    return Value(static_cast<int64_t>(std::strtoll(token.c_str(), nullptr, 10)));
  }

  Value parse_array() {
    consume();  // '['
    Array arr;
    skip_ws();
    if (peek() == ']') {
      consume();
      return Value(std::move(arr));
    }
    while (true) {
      arr.push_back(parse_value());
      skip_ws();
      char c = consume();
      if (c == ']') break;
      if (c != ',') throw std::runtime_error("Expected ',' or ']' in array");
    }
    return Value(std::move(arr));
  }

  Value parse_object() {
    consume();  // '{'
    Object obj;
    skip_ws();
    if (peek() == '}') {
      consume();
      return Value(std::move(obj));
    }
    while (true) {
      skip_ws();
      std::string key = parse_string();
      skip_ws();
      if (consume() != ':') throw std::runtime_error("Expected ':' in object");
      obj[std::move(key)] = parse_value();
      skip_ws();
      char c = consume();
      if (c == '}') break;
      if (c != ',') throw std::runtime_error("Expected ',' or '}' in object");
    }
    return Value(std::move(obj));
  }
};

inline void serialize_string(const std::string& s, std::string& out) {
  out.push_back('"');
  for (unsigned char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", static_cast<unsigned int>(c));
          out += buf;
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  out.push_back('"');
}

inline void serialize_value(const Value& v, std::string& out) {
  if (v.is_null()) {
    out += "null";
  } else if (v.is_bool()) {
    out += (v.as_bool() ? "true" : "false");
  } else if (v.is_int()) {
    out += std::to_string(v.as_int());
  } else if (v.is_double()) {
    char buf[64];
    std::snprintf(buf, sizeof(buf), "%.6g", v.as_double());
    out += buf;
  } else if (v.is_string()) {
    serialize_string(v.as_string(), out);
  } else if (v.is_array()) {
    out.push_back('[');
    const auto& arr = v.as_array();
    for (size_t i = 0; i < arr.size(); ++i) {
      if (i > 0) out.push_back(',');
      serialize_value(arr[i], out);
    }
    out.push_back(']');
  } else if (v.is_object()) {
    out.push_back('{');
    const auto& obj = v.as_object();
    bool first = true;
    for (const auto& [k, val] : obj) {
      if (!first) out.push_back(',');
      first = false;
      serialize_string(k, out);
      out.push_back(':');
      serialize_value(val, out);
    }
    out.push_back('}');
  }
}

inline std::string stringify(const Value& v) {
  std::string out;
  out.reserve(256);
  serialize_value(v, out);
  return out;
}

inline Value parse(const std::string& s) {
  return Parser(s).parse();
}

}  // namespace verdor::json
