// Versioned, scalar-only WebAssembly ABI. No Rust memory layouts or packed
// moves cross the boundary. The worker owns one engine/session at a time.
use russian_draughts_classic::{ClassicEngine, ClassicEngineConfig, ClassicSearchStopReason, Game, Side, Move};
use russian_draughts_classic::api::{checked_position, resolve_legal_move, legal_moves, MoveSpec};
use std::{cell::RefCell, time::Duration};

struct Session {
    engine: ClassicEngine,
    game: Option<Game>,
    result: Vec<u32>,
}
thread_local! { static SESSION: RefCell<Option<Session>> = const { RefCell::new(None) }; }
fn spec(from: u32, to: u32, captures: u32) -> Option<MoveSpec> {
    if from >= 32 || to >= 32 { return None; }
    Some(MoveSpec { from: from as u8, to: to as u8, captures })
}
fn push_move(out: &mut Vec<u32>, mv: Move) {
    out.extend([mv.from() as u32, mv.to() as u32, mv.captures()]);
}
#[no_mangle] pub extern "C" fn rd_abi() -> u32 { 3 }
#[no_mangle] pub extern "C" fn rd_configure(hash: u32) -> u32 {
    if !matches!(hash, 4|8|16|32) { return 0; }
    let config = ClassicEngineConfig { tt_megabytes: hash as usize, time_check_interval: 256, ..Default::default() };
    let Ok(engine) = ClassicEngine::try_new(config) else { return 0; };
    SESSION.with(|s| *s.borrow_mut() = Some(Session {engine, game: None, result: Vec::new()}));
    1
}
#[no_mangle] pub extern "C" fn rd_reset(w: u32, b: u32, k: u32, turn: u32, reversible: u32) -> u32 {
    let side = match turn { 0=>Side::White, 1=>Side::Black, _=>return 0 };
    let Ok(p)=checked_position(w,b,k,side) else { return 0; };
    SESSION.with(|s| {
        let mut s=s.borrow_mut(); let Some(s)=s.as_mut() else { return 0; };
        let mut game=Game::new(p); game.analyzer_seed_reversible_plies(reversible.min(255) as u8);
        s.game=Some(game); s.result.clear(); 1
    })
}
#[no_mangle] pub extern "C" fn rd_play(from:u32,to:u32,captures:u32) -> u32 {
    let Some(spec)=spec(from,to,captures) else {return 0;};
    SESSION.with(|s| {
        let mut s=s.borrow_mut(); let Some(g)=s.as_mut().and_then(|s|s.game.as_mut()) else {return 0;};
        // Historical PDN analysis can replay board-legal moves past a
        // claim/adjudication; preserve counters and enforce history capacity.
        let Ok(mv)=resolve_legal_move(g.position(),spec) else {return 0;};
        if g.history().remaining_capacity()==0 {return 0;}
        g.play(mv);1
    })
}
#[no_mangle] pub extern "C" fn rd_legal() -> u32 {
    SESSION.with(|s| {
        let mut s=s.borrow_mut();let Some(s)=s.as_mut() else {return 0;};
        let Some(g)=s.game.as_ref() else {return 0;};
        let Ok(moves)=legal_moves(g.position()) else {return 0;};
        s.result.clear();
        for m in moves.iter() {s.result.extend([m.from as u32,m.to as u32,m.captures]);}
        1
    })
}
#[no_mangle] pub extern "C" fn rd_board() -> u32 {
    SESSION.with(|s| {
        let mut s=s.borrow_mut();let Some(s)=s.as_mut() else {return 0;};
        let Some(g)=s.game.as_ref() else {return 0;};let p=g.position();
        s.result=vec![p.white,p.black,p.kings,p.side_to_move as u32];1
    })
}
#[no_mangle] pub extern "C" fn rd_clock() -> u32 {
    SESSION.with(|s|s.borrow().as_ref().and_then(|s|s.game.as_ref()).map_or(u32::MAX,|g|g.counters().king_only_plies as u32))
}
#[no_mangle] pub extern "C" fn rd_eval(from:u32,to:u32,captures:u32) -> i32 {
    let Some(spec)=spec(from,to,captures) else {return i32::MIN;};
    SESSION.with(|s| {
        let s=s.borrow();let Some(s)=s.as_ref() else {return i32::MIN;};
        let Some(g)=s.game.as_ref() else {return i32::MIN;};
        let Ok(mv)=resolve_legal_move(g.position(),spec) else {return i32::MIN;};
        if g.history().remaining_capacity()==0 {return i32::MIN;}
        let mut child=g.clone();child.play(mv);-s.engine.evaluate_score(&child)
    })
}
#[no_mangle] pub extern "C" fn rd_search(from:u32,to:u32,captures:u32,depth:u32,time_ms:u32,alpha:i32) -> u32 {
    if !(1..=64).contains(&depth)||!(1..=20000).contains(&time_ms) {return 0;}
    let Some(spec)=spec(from,to,captures) else {return 0;};
    SESSION.with(|s| {
        let mut s=s.borrow_mut();let Some(s)=s.as_mut() else {return 0;};
        let Some(g)=s.game.as_ref() else {return 0;};
        let Ok(mv)=resolve_legal_move(g.position(),spec) else {return 0;};
        let (r,exact)=s.engine.analyzer_root_move(g,mv,depth as u8,Duration::from_millis(time_ms as u64),(alpha!=i32::MIN).then_some(alpha));
        let n=r.stats.nodes;
        let reason=match r.stop_reason {
            ClassicSearchStopReason::Completed=>0, ClassicSearchStopReason::TimeLimit=>1,
            ClassicSearchStopReason::NodeLimit=>2, ClassicSearchStopReason::ExternalStop=>3,
            ClassicSearchStopReason::HistoryLimit=>4, ClassicSearchStopReason::ProvenWinOrLoss=>5,
        };
        s.result=vec![r.score as u32,r.depth as u32,n as u32,(n>>32) as u32,exact as u32,reason];
        for mv in r.principal_variation {push_move(&mut s.result,mv);}
        1
    })
}
#[no_mangle] pub extern "C" fn rd_result_ptr() -> *const u32 {
    SESSION.with(|s|s.borrow().as_ref().map_or(std::ptr::null(),|s|s.result.as_ptr()))
}
#[no_mangle] pub extern "C" fn rd_result_len() -> u32 {
    SESSION.with(|s|s.borrow().as_ref().map_or(0,|s|s.result.len() as u32))
}
