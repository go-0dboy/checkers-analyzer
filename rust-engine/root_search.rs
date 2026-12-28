// Additive, full-window search of one canonical root move at a common depth.
// No root TT entry is stored for a restricted root; the original search,
// evaluator and recursive move ordering remain those of v1.11.1.
impl ClassicEngine {
    pub fn analyzer_root_move(&mut self, root: &Game, mv: Move, depth: u8, time: Duration) -> SearchResult {
        self.active_stop = self.prepared_stop.take().unwrap_or_else(|| SearchControl {
            stop_requested: Arc::new(AtomicBool::new(false)),
        });
        self.tt.new_search();
        self.history.fill(0);
        self.killers.fill([Move::EMPTY; 2]);
        self.counter_moves.fill(Move::EMPTY);
        self.pv_len.fill(0);
        self.stats = SearchStats::default();
        self.start = Instant::now();
        self.deadline = self.start.checked_add(time);
        self.node_limit = None;
        let depth = depth.clamp(1, (MAX_SEARCH_PLY - 2) as u8);
        let mut game = root.clone();
        let len = crate::count_legal_moves(game.position());
        let decision = ClassicSearchDecision::Move(mv);
        // A restricted board analysis does not claim an optional draw instead
        // of the requested move. A declared claim by that move is optional.
        match game.status_with_legal_count(len) {
            GameStatus::Finished(result) => return self.finish_result(
                decision, terminal_score(game.position().side_to_move, result, 0), depth,
                SearchStopReason::Completed, vec![mv]),
            GameStatus::NeedsAdjudication(_) => return self.finish_result(
                decision, self.config.unresolved_adjudication_score, 0,
                SearchStopReason::Completed, vec![mv]),
            _ => {}
        }
        if game.history().remaining_capacity() == 0 {
            return self.finish_result(decision, 0, 0, SearchStopReason::HistoryLimit, vec![mv]);
        }
        let claim = game.move_creates_third_repetition(mv);
        game.play(mv);
        let fallback = -self.evaluator.score(&game);
        let mut workspace = SearchWorkspace::new();
        let ext = self.extension_for_move(len, depth as i16, mv, self.config.search.max_extensions_per_line);
        let child_extensions = self.config.search.max_extensions_per_line.saturating_sub(ext);
        let searched = self.visit_node(false, 0).and_then(|_| self.negamax(
            &mut game, depth as i16 - 1 + ext as i16, 1,
            -SCORE_INF, SCORE_INF, true, child_extensions, mv, &mut workspace,
        ));
        match searched {
            Ok(score) => {
                let score = if claim { (-score).max(0) } else { -score };
                self.set_pv(0, mv);
                let direct = self.pv_line(0);
                let pv = self.validated_pv(root, &direct);
                self.finish_result(decision, score, depth, SearchStopReason::Completed, pv)
            }
            Err(abort) => self.finish_result(decision, fallback, 0, abort.stop_reason(), vec![mv]),
        }
    }
}
