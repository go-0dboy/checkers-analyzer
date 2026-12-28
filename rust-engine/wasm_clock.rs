// Browser monotonic clock adapter. No clock dependency or WASI runtime.
#[link(wasm_import_module = "env")]
extern "C" { fn rd_now_ms() -> f64; fn rd_progress(lo: u32, hi: u32); }
pub(crate) fn report_nodes(n: u64) { unsafe { rd_progress(n as u32, (n >> 32) as u32) } }
#[derive(Clone, Copy, Debug, PartialEq, PartialOrd)]
pub(crate) struct Instant(f64);
impl Instant {
    pub(crate) fn now() -> Self { Self(unsafe { rd_now_ms() }) }
    pub(crate) fn checked_add(self, d: std::time::Duration) -> Option<Self> {
        let x = self.0 + d.as_secs_f64() * 1000.0;
        x.is_finite().then_some(Self(x))
    }
    pub(crate) fn elapsed(self) -> std::time::Duration {
        std::time::Duration::from_secs_f64(((Self::now().0 - self.0) / 1000.0).max(0.0))
    }
}
