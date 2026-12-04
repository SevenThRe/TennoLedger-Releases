use std::{
    ffi::c_void,
    mem::{size_of, zeroed},
    os::windows::io::AsRawHandle,
    process::Child,
};
type Handle = *mut c_void;
#[repr(C)]
struct Basic {
    process_time: i64,
    job_time: i64,
    flags: u32,
    min_working: usize,
    max_working: usize,
    active_processes: u32,
    affinity: usize,
    priority: u32,
    scheduling: u32,
}
#[repr(C)]
struct Io {
    read_ops: u64,
    write_ops: u64,
    other_ops: u64,
    read_bytes: u64,
    write_bytes: u64,
    other_bytes: u64,
}
#[repr(C)]
struct Extended {
    basic: Basic,
    io: Io,
    process_memory: usize,
    job_memory: usize,
    peak_process_memory: usize,
    peak_job_memory: usize,
}
#[link(name = "kernel32")]
extern "system" {
    fn CreateJobObjectW(attributes: *const c_void, name: *const u16) -> Handle;
    fn SetInformationJobObject(
        job: Handle,
        class: i32,
        info: *const c_void,
        length: u32,
    ) -> i32;
    fn AssignProcessToJobObject(job: Handle, process: Handle) -> i32;
    fn CloseHandle(handle: Handle) -> i32;
}
/// Kill-on-close job; every attached process dies when the handle closes.
pub(crate) struct Job(Handle);
// Job object handles may be used from any thread.
unsafe impl Send for Job {}
unsafe impl Sync for Job {}
impl Job {
    pub(crate) fn new() -> Result<Self, String> {
        unsafe {
            let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if h.is_null() {
                return Err("helper-start-failed".into());
            }
            let job = Self(h);
            let mut info: Extended = zeroed();
            info.basic.flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if SetInformationJobObject(
                h,
                9,
                &info as *const _ as *const c_void,
                size_of::<Extended>() as u32,
            ) == 0
            {
                return Err("helper-start-failed".into());
            }
            Ok(job)
        }
    }
    pub(crate) fn attach(&self, child: &Child) -> Result<(), String> {
        unsafe {
            if AssignProcessToJobObject(self.0, child.as_raw_handle()) == 0 {
                return Err("helper-start-failed".into());
            }
            Ok(())
        }
    }
}
impl Drop for Job {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.0);
        }
    }
}
