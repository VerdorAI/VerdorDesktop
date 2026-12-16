CXX ?= g++
PKG_CONFIG ?= pkg-config

CXXFLAGS ?= -std=c++17 -O2 -Wall -Wextra
PKGS := atspi-2 gio-2.0 glib-2.0
PKG_CFLAGS := $(shell $(PKG_CONFIG) --cflags $(PKGS))
PKG_LIBS := $(shell $(PKG_CONFIG) --libs $(PKGS))

SRCS := src/main.cpp src/session_probe.cpp src/atspi_engine.cpp
TARGET := verdor-computer-helper

.PHONY: all clean

all: $(TARGET)

$(TARGET): $(SRCS) src/json_codec.hpp src/protocol.hpp src/session_probe.hpp src/atspi_engine.hpp
	$(CXX) $(CXXFLAGS) -Isrc $(PKG_CFLAGS) $(SRCS) -o $(TARGET) $(PKG_LIBS) -ldl -lpthread

clean:
	rm -f $(TARGET)
