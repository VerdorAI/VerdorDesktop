#include <windows.h>
#include <unknwn.h>

#include <cstdint>
#include <string>

namespace verdor::win {

namespace {

// Windows.Graphics.Capture.GraphicsCaptureSession::IsSupported() via WinRT IGraphicsCaptureSessionStatics
// IID {2224A540-5974-49AA-B232-0882536F4CB5}
constexpr GUID kIID_IGraphicsCaptureSessionStatics = {
    0x2224A540,
    0x5974,
    0x49AA,
    {0xB2, 0x32, 0x08, 0x82, 0x53, 0x6F, 0x4C, 0xB5},
};

struct IGraphicsCaptureSessionStaticsRaw : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE GetIids(ULONG* iidCount, GUID** iids) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetRuntimeClassName(void** className) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetTrustLevel(int* trustLevel) = 0;
  virtual HRESULT STDMETHODCALLTYPE IsSupported(unsigned char* result) = 0;
};

struct HStringHeaderPlaceholder {
  void* reserved1;
  char reserved2[16];
};

using RoInitializeFn = HRESULT(WINAPI*)(int);
using RoUninitializeFn = void(WINAPI*)();
using RoGetActivationFactoryFn = HRESULT(WINAPI*)(void*, REFIID, void**);
using WindowsCreateStringReferenceFn = HRESULT(WINAPI*)(const wchar_t*, UINT32, HStringHeaderPlaceholder*, void**);

}  // namespace

struct WgcProbeResult {
  bool supported = false;
  std::string reason;
};

WgcProbeResult probe_wgc_runtime() {
  HMODULE combase = LoadLibraryW(L"combase.dll");
  if (!combase) {
    return {false, "combase_unavailable"};
  }

  auto pRoInitialize = reinterpret_cast<RoInitializeFn>(GetProcAddress(combase, "RoInitialize"));
  auto pRoUninitialize = reinterpret_cast<RoUninitializeFn>(GetProcAddress(combase, "RoUninitialize"));
  auto pRoGetActivationFactory =
      reinterpret_cast<RoGetActivationFactoryFn>(GetProcAddress(combase, "RoGetActivationFactory"));
  auto pCreateStrRef =
      reinterpret_cast<WindowsCreateStringReferenceFn>(GetProcAddress(combase, "WindowsCreateStringReference"));

  if (!pRoInitialize || !pRoUninitialize || !pRoGetActivationFactory || !pCreateStrRef) {
    HMODULE str_dll = LoadLibraryW(L"api-ms-win-core-winrt-string-l1-1-0.dll");
    if (str_dll) {
      pCreateStrRef = reinterpret_cast<WindowsCreateStringReferenceFn>(
          GetProcAddress(str_dll, "WindowsCreateStringReference"));
    }
    if (!pRoInitialize || !pRoUninitialize || !pRoGetActivationFactory || !pCreateStrRef) {
      FreeLibrary(combase);
      return {false, "winrt_apis_unavailable"};
    }
  }

  // RO_INIT_MULTITHREADED = 1
  HRESULT hr_init = pRoInitialize(1);
  const bool did_init = SUCCEEDED(hr_init);

  constexpr wchar_t kClassName[] = L"Windows.Graphics.Capture.GraphicsCaptureSession";
  HStringHeaderPlaceholder header{};
  void* hstr = nullptr;
  HRESULT hr = pCreateStrRef(kClassName, static_cast<UINT32>(wcslen(kClassName)), &header, &hstr);
  if (FAILED(hr) || !hstr) {
    if (did_init) pRoUninitialize();
    FreeLibrary(combase);
    return {false, "winrt_string_failed"};
  }

  IGraphicsCaptureSessionStaticsRaw* statics = nullptr;
  hr = pRoGetActivationFactory(hstr, kIID_IGraphicsCaptureSessionStatics, reinterpret_cast<void**>(&statics));
  if (FAILED(hr) || !statics) {
    if (did_init) pRoUninitialize();
    FreeLibrary(combase);
    return {false, "wgc_activation_unsupported"};
  }

  unsigned char supported_byte = 0;
  hr = statics->IsSupported(&supported_byte);
  statics->Release();
  if (did_init) pRoUninitialize();
  FreeLibrary(combase);

  if (FAILED(hr) || supported_byte == 0) {
    return {false, "wgc_graphics_capture_not_supported"};
  }
  return {true, ""};
}

}  // namespace verdor::win
