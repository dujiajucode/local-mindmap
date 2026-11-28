#import <AppKit/AppKit.h>
#include <node_api.h>
#include <string.h>

static napi_value setDocumentIcon(napi_env env, napi_callback_info info) {
  size_t argumentCount = 2;
  napi_value arguments[2];
  void *handleBytes;
  void *pathBytes;
  size_t handleLength;
  size_t pathLength;

  if (napi_get_cb_info(env, info, &argumentCount, arguments, NULL, NULL) != napi_ok ||
      argumentCount != 2 ||
      napi_get_buffer_info(env, arguments[0], &handleBytes, &handleLength) != napi_ok ||
      handleLength != sizeof(void *) ||
      napi_get_buffer_info(env, arguments[1], &pathBytes, &pathLength) != napi_ok ||
      pathLength == 0) {
    napi_throw_type_error(env, NULL, "Expected a native window handle and a UTF-8 icon path");
    return NULL;
  }

  void *viewPointer;
  memcpy(&viewPointer, handleBytes, sizeof(viewPointer));
  @autoreleasepool {
    NSView *view = (__bridge NSView *)viewPointer;
    NSButton *button = [view.window standardWindowButton:NSWindowDocumentIconButton];
    if (button) {
      NSString *path = [[NSString alloc] initWithBytes:pathBytes length:pathLength encoding:NSUTF8StringEncoding];
      NSImage *image = [[NSImage alloc] initWithContentsOfFile:path];
      if (image) button.image = image;
    }
  }
  return NULL;
}

NAPI_MODULE_INIT() {
  napi_value setter;
  if (napi_create_function(env, "setDocumentIcon", NAPI_AUTO_LENGTH, setDocumentIcon, NULL, &setter) != napi_ok) {
    return NULL;
  }
  return setter;
}
