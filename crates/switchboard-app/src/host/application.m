#import <AppKit/AppKit.h>
#include <stdbool.h>

// The two event methods and protocol hierarchy from CEF 145's
// include/cef_application_mac.h. The framework is loaded at runtime.
@protocol CrAppProtocol
- (BOOL)isHandlingSendEvent;
@end

@protocol CrAppControlProtocol <CrAppProtocol>
- (void)setHandlingSendEvent:(BOOL)handling;
@end

@protocol CefAppProtocol <CrAppControlProtocol>
@end

extern void switchboard_request_quit(void);
extern void switchboard_did_become_active(void);
extern void switchboard_window_resized(double width, double height, bool live);

@interface SwitchboardApplication : NSApplication <CefAppProtocol, NSApplicationDelegate, NSWindowDelegate>
@property(nonatomic, getter=isHandlingSendEvent) BOOL handlingSendEvent;
@end

@implementation SwitchboardApplication

// Chromium defers closing WebContents during nested AppKit event dispatch.
- (void)sendEvent:(NSEvent *)event {
    BOOL previous = _handlingSendEvent;
    _handlingSendEvent = YES;
    @try {
        [super sendEvent:event];
    } @finally {
        _handlingSendEvent = previous;
    }
}

// Rust closes the browsers and quits the CEF loop after OnBeforeClose.
// NSApplication's default terminate: would exit before cef_shutdown.
- (void)terminate:(id)sender {
    switchboard_request_quit();
}

- (BOOL)windowShouldClose:(NSWindow *)sender {
    switchboard_request_quit();
    return NO;
}

- (void)applicationDidBecomeActive:(NSNotification *)notification {
    switchboard_did_become_active();
}

- (BOOL)applicationShouldHandleReopen:(NSApplication *)app hasVisibleWindows:(BOOL)visible {
    if (!visible) {
        [app.windows.firstObject makeKeyAndOrderFront:nil];
    }
    if (@available(macOS 14.0, *)) {
        [app activate];
    } else {
        [app activateIgnoringOtherApps:YES];
    }
    return YES;
}

- (void)windowDidResize:(NSNotification *)notification {
    NSWindow *window = notification.object;
    NSSize size = window.frame.size;
    switchboard_window_resized(size.width, size.height, window.inLiveResize);
}

- (void)windowDidEndLiveResize:(NSNotification *)notification {
    NSWindow *window = notification.object;
    NSSize size = window.frame.size;
    switchboard_window_resized(size.width, size.height, false);
}

@end

void *switchboard_shared_application(void) {
    @autoreleasepool {
        NSApplication *app = [SwitchboardApplication sharedApplication];
        return [app isKindOfClass:SwitchboardApplication.class] ? (__bridge void *)app : NULL;
    }
}
