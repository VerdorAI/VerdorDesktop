cmake_minimum_required(VERSION 3.20)
project(verdor_computer_helper LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

find_package(PkgConfig REQUIRED)
pkg_check_modules(ATSPI REQUIRED atspi-2)
pkg_check_modules(GIO REQUIRED gio-2.0)
pkg_check_modules(GLIB REQUIRED glib-2.0)

add_executable(verdor-computer-helper
  src/main.cpp
  src/session_probe.cpp
  src/atspi_engine.cpp
)

target_include_directories(verdor-computer-helper PRIVATE
  src
  ${ATSPI_INCLUDE_DIRS}
  ${GIO_INCLUDE_DIRS}
  ${GLIB_INCLUDE_DIRS}
)

target_compile_options(verdor-computer-helper PRIVATE
  -Wall
  -Wextra
  ${ATSPI_CFLAGS_OTHER}
  ${GIO_CFLAGS_OTHER}
  ${GLIB_CFLAGS_OTHER}
)

target_link_libraries(verdor-computer-helper PRIVATE
  ${ATSPI_LIBRARIES}
  ${GIO_LIBRARIES}
  ${GLIB_LIBRARIES}
  dl
  pthread
)

if(ATSPI_LIBRARY_DIRS OR GIO_LIBRARY_DIRS OR GLIB_LIBRARY_DIRS)
  target_link_directories(verdor-computer-helper PRIVATE
    ${ATSPI_LIBRARY_DIRS}
    ${GIO_LIBRARY_DIRS}
    ${GLIB_LIBRARY_DIRS}
  )
endif()
