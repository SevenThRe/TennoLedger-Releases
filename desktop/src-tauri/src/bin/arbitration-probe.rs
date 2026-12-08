//! Offline parser replay. No app database or game writes.
#![allow(dead_code)]
#[allow(dead_code)] #[path = "../i18n_error.rs"] mod i18n_error;
#[cfg(test)] #[path = "../acquisition.rs"] mod acquisition;
#[cfg(test)] #[path = "../inventory_data.rs"] mod inventory_data;
#[path = "../account_mastery.rs"]
mod account_mastery;
#[path = "../account_scope.rs"]
mod account_scope;
#[path = "../account_signals.rs"]
mod account_signals;
#[path = "../riven_inventory.rs"]
mod riven_inventory;
#[path = "../collection.rs"]
mod collection;
#[path = "../arbitration_run.rs"]
mod arbitration_run;
use std::io::Read;
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().collect();
    let path = args
        .get(1)
        .ok_or("usage: arbitration-probe INPUT.log OUTPUT.json")?;
    let out = args.get(2).ok_or("missing OUTPUT.json")?;
    let mut parser = arbitration_run::Parser::new("offline-replay", path);
    let mut file = std::fs::File::open(path)?;
    let mut buffer = [0u8; 65536];
    loop {
        let n = file.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        parser.feed(&buffer[..n]);
    }
    parser.eof();
    for run in &parser.finished {
        println!(
            "{} {} {} waves={} drones={} rewardCycles={:?} missionSeconds={:?}",
            run.id,
            run.node_id,
            run.status,
            run.waves_completed,
            run.drone_spawns,
            run.reward_cycles,
            run.duration()
        );
    }
    std::fs::write(out, serde_json::to_vec_pretty(&parser.finished)?)?;
    Ok(())
}
