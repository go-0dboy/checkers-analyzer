// Additive, search of one canonical root move at a common depth.
// Optional null window is used only to discard a live MultiPV sibling.
// No root TT entry is stored for a restricted root; the original search,
// evaluator and recursive move ordering remain those of v1.11.1.
impl ClassicEngine {
    pub fn analyzer_root_move(&mut self, root: &Game, mv: Move, depth: u8, time: Duration, alpha: Option<i32>) -> (SearchResult, bool) {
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
            GameStatus::Finished(result) => return (self.finish_result(
                decision, terminal_score(game.position().side_to_move, result, 0), depth,
                SearchStopReason::Completed, vec![mv]), true),
            GameStatus::NeedsAdjudication(_) => return (self.finish_result(
                decision, self.config.unresolved_adjudication_score, 0,
                SearchStopReason::Completed, vec![mv]), false),
            _ => {}
        }
        if game.history().remaining_capacity() == 0 {
            return (self.finish_result(decision, 0, 0, SearchStopReason::HistoryLimit, vec![mv]), false);
        }
        let claim = game.move_creates_third_repetition(mv);
        game.play(mv);
        let fallback = -self.evaluator.score(&game);
        let mut workspace = SearchWorkspace::new();
        let ext = self.extension_for_move(len, depth as i16, mv, self.config.search.max_extensions_per_line);
        let child_extensions = self.config.search.max_extensions_per_line.saturating_sub(ext);
        // Comparable root scores come from a full window. A fail-low
        // sibling is only an upper bound; any contender is re-searched.
        let alpha = alpha.filter(|a| (-SCORE_INF..SCORE_INF).contains(a) && !claim);
        let mut exact = alpha.is_none();
        let (lo, hi) = alpha.map_or((-SCORE_INF, SCORE_INF), |a| (-a - 1, -a));
        let mut searched = self.visit_node(false, 0).and_then(|_| self.negamax(
            &mut game, depth as i16 - 1 + ext as i16, 1,
            lo, hi, exact, child_extensions, mv, &mut workspace,
        ));
        if let (Some(a), Ok(score)) = (alpha, searched) {
            if -score > a {
                exact = true;
                searched = self.negamax(&mut game, depth as i16 - 1 + ext as i16, 1,
                    -SCORE_INF, SCORE_INF, true, child_extensions, mv, &mut workspace);
            }
        }
        match searched {
            Ok(score) => {
                let score = if claim { (-score).max(0) } else { -score };
                self.set_pv(0, mv);
                let direct = self.pv_line(0);
                let pv = if exact { self.validated_pv(root, &direct) } else { vec![mv] };
                (self.finish_result(decision, score, depth, SearchStopReason::Completed, pv), exact)
            }
            Err(abort) => (self.finish_result(decision, fallback, 0, abort.stop_reason(), vec![mv]), false),
        }
    }
}
