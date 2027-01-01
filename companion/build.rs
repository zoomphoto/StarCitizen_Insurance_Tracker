fn main() -> Result<(), Box<dyn std::error::Error>> {
    let protoc = protoc_bin_vendored::protoc_bin_path()?;
    // SAFETY: build scripts run single-threaded before compilation starts.
    unsafe {
        std::env::set_var("PROTOC", protoc);
    }

    tonic_prost_build::configure()
        .build_server(false)
        .compile_protos(&["proto/sc/game/telemetry/v1/api.proto"], &["proto"])?;

    println!("cargo:rerun-if-changed=proto/sc/game/telemetry/v1/api.proto");
    println!("cargo:rerun-if-changed=proto/sc/game/telemetry/v1/types.proto");
    Ok(())
}
