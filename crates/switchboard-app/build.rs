use std::{env, path::PathBuf, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=src/host/application.m");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }

    // Only the AppKit event boundary needs Objective-C. Use the same Apple
    // tools as the Rust linker, without requiring a CEF SDK for cargo test.
    for name in ["DEVELOPER_DIR", "SDKROOT", "MACOSX_DEPLOYMENT_TARGET"] {
        println!("cargo:rerun-if-env-changed={name}");
    }
    let object = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("application.o");
    let arch = env::var("CARGO_CFG_TARGET_ARCH").unwrap();
    let arch = if arch == "aarch64" { "arm64" } else { &arch };
    let status = Command::new("xcrun")
        .args(["--sdk", "macosx", "clang", "-arch", arch])
        .args(["-fobjc-arc", "-fobjc-exceptions", "-fvisibility=hidden"])
        .args([
            "-O2",
            "-Wall",
            "-Werror",
            "-c",
            "src/host/application.m",
            "-o",
        ])
        .arg(&object)
        .status()
        .expect("could not run the macOS SDK compiler");
    assert!(
        status.success(),
        "could not compile the AppKit event handler"
    );
    println!("cargo:rustc-link-arg={}", object.display());
}
