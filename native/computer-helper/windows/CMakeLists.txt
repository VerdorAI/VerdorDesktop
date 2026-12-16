cmake_minimum_required(VERSION 3.22)
project(verdor_computer_helper LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

add_executable(verdor-computer-helper
  src/main.cpp
  src/uia_engine.cpp
  src/wgc_probe.cpp
)

target_include_directories(verdor-computer-helper PRIVATE src)
target_compile_definitions(verdor-computer-helper PRIVATE
  UNICODE
  _UNICODE
  WIN32_LEAN_AND_MEAN
  NOMINMAX
  _WIN32_WINNT=0x0A00
)

if(MSVC)
  target_compile_options(verdor-computer-helper PRIVATE /W4 /EHsc /utf-8)
endif()

target_link_libraries(verdor-computer-helper PRIVATE
  ole32
  oleaut32
  user32
  advapi32
  wtsapi32
  dwmapi
  shcore
  uiautomationcore
)
