import { useEffect, useState } from 'react';
import { Award, RefreshCw, Trophy, Users } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { computeTeamScores } from '../lib/gameLogic';

interface LeaderboardScreenProps {
  onBack: () => void;
}

interface PlayerStatRow {
  playerKey: string;
  name: string;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  points: number;
  suites: number;
  isAI: boolean;
}

interface RecentMatchRow {
  id: string;
  dateLabel: string;
  pointsA: number;
  pointsB: number;
  setsA: number;
  setsB: number;
  winnerLabel: string;
  winnerTeam: 'A' | 'B' | 'DRAW';
  playersA: string[];
  playersB: string[];
}

type SortKey = 'wins' | 'points' | 'winRate' | 'suites';

export function LeaderboardScreen({ onBack }: LeaderboardScreenProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<PlayerStatRow[]>([]);
  const [recentMatches, setRecentMatches] = useState<RecentMatchRow[]>([]);
  const [sortBy, setSortBy] = useState<SortKey>('wins');
  const [includeAI, setIncludeAI] = useState(false);
  const [tab, setTab] = useState<'leaderboard' | 'history'>('leaderboard');

  const loadLeaderboard = async () => {
    setLoading(true);
    setError(null);
    try {
      const [{ data: gamesData, error: gErr }, { data: playersData, error: pErr }] = await Promise.all([
        supabase
          .from('games')
          .select('id, claimed_sets, created_at')
          .order('created_at', { ascending: false })
          .limit(200),
        supabase
          .from('game_players')
          .select('game_id, player_id, display_name, team, is_ai, is_spectator'),
      ]);

      if (gErr) throw gErr;
      if (pErr) throw pErr;

      const byGame = new Map<string, Array<{ player_id: string; display_name: string; team: string | null; is_ai: boolean; is_spectator?: boolean }>>();
      (playersData || []).forEach((p: any) => {
        if (p.is_spectator) return;
        const list = byGame.get(p.game_id) || [];
        list.push(p);
        byGame.set(p.game_id, list);
      });

      const statsMap = new Map<string, PlayerStatRow>();
      const history: RecentMatchRow[] = [];

      (gamesData || []).forEach((g: any) => {
        const claimed = g.claimed_sets || {};
        const { pointsA, pointsB, setsA, setsB, totalClaimed } = computeTeamScores(claimed);
        if (totalClaimed < 8) return; // only finished matches

        const winTeam: 'A' | 'B' | 'DRAW' = pointsA > pointsB ? 'A' : pointsB > pointsA ? 'B' : 'DRAW';
        const seats = byGame.get(g.id) || [];

        const playersA: string[] = [];
        const playersB: string[] = [];

        seats.forEach((seat) => {
          if (seat.team === 'A') playersA.push(seat.display_name);
          else if (seat.team === 'B') playersB.push(seat.display_name);

          const key = seat.is_ai ? `ai:${seat.display_name}` : `u:${seat.player_id || seat.display_name}`;
          const existing = statsMap.get(key) || {
            playerKey: key,
            name: seat.display_name || 'Player',
            games: 0,
            wins: 0,
            losses: 0,
            draws: 0,
            points: 0,
            suites: 0,
            isAI: Boolean(seat.is_ai),
          };
          existing.name = seat.display_name || existing.name;
          existing.games += 1;
          if (winTeam === 'DRAW') existing.draws += 1;
          else if (seat.team === winTeam) existing.wins += 1;
          else existing.losses += 1;
          if (seat.team === 'A') {
            existing.points += pointsA;
            existing.suites += setsA;
          } else if (seat.team === 'B') {
            existing.points += pointsB;
            existing.suites += setsB;
          }
          statsMap.set(key, existing);
        });

        const d = g.created_at ? new Date(g.created_at) : null;
        history.push({
          id: g.id,
          dateLabel: d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Recent',
          pointsA,
          pointsB,
          setsA,
          setsB,
          winnerTeam: winTeam,
          winnerLabel: winTeam === 'A' ? 'Team Gold' : winTeam === 'B' ? 'Team Cobalt' : 'Draw',
          playersA,
          playersB,
        });
      });

      setRows(Array.from(statsMap.values()));
      setRecentMatches(history.slice(0, 25));
    } catch (err: any) {
      setError(err?.message || 'Could not load leaderboard data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLeaderboard();
  }, []);

  const visibleRows = rows
    .filter((r) => includeAI || !r.isAI)
    .sort((a, b) => {
      if (sortBy === 'points') return b.points - a.points || b.wins - a.wins;
      if (sortBy === 'suites') return b.suites - a.suites || b.points - a.points;
      if (sortBy === 'winRate') {
        const ra = a.games ? a.wins / a.games : 0;
        const rb = b.games ? b.wins / b.games : 0;
        return rb - ra || b.games - a.games;
      }
      return b.wins - a.wins || b.points - a.points;
    });

  return (
    <div className="min-h-screen bg-[#080d1a] text-white px-3 sm:px-5 py-4">
      <div className="max-w-4xl mx-auto space-y-4">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 border border-slate-800 rounded-2xl px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Trophy className="w-5 h-5 text-amber-400" />
            <div>
              <h1 className="text-lg sm:text-xl font-extrabold text-amber-300 leading-tight">Leaderboard</h1>
              <p className="text-[11px] text-slate-400">Live stats from completed matches</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={loadLeaderboard}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              onClick={onBack}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white"
            >
              Back
            </button>
          </div>
        </div>

        {/* Tabs & Filters */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex bg-slate-900 border border-slate-800 rounded-xl p-1 gap-1">
            <button
              onClick={() => setTab('leaderboard')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold ${
                tab === 'leaderboard' ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Award className="w-3.5 h-3.5" />
              Rankings
            </button>
            <button
              onClick={() => setTab('history')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold ${
                tab === 'history' ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Recent Matches ({recentMatches.length})
            </button>
          </div>

          {tab === 'leaderboard' && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeAI}
                  onChange={(e) => setIncludeAI(e.target.checked)}
                  className="accent-amber-400"
                />
                Include AI Bots
              </label>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                className="bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-amber-200"
              >
                <option value="wins">Sort: Wins</option>
                <option value="points">Sort: Total Points</option>
                <option value="winRate">Sort: Win Rate</option>
                <option value="suites">Sort: Suites Claimed</option>
              </select>
            </div>
          )}
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="text-center py-12 text-sm text-slate-400">Loading match records...</div>
        ) : tab === 'leaderboard' ? (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
            {visibleRows.length === 0 ? (
              <div className="text-center py-12 text-sm text-slate-400">
                No completed matches recorded yet. Finish a match to see rankings here!
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead className="bg-slate-950/70 border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-3 py-2.5">#</th>
                      <th className="px-3 py-2.5">Player</th>
                      <th className="px-3 py-2.5 text-right">W</th>
                      <th className="px-3 py-2.5 text-right">L</th>
                      <th className="px-3 py-2.5 text-right">D</th>
                      <th className="px-3 py-2.5 text-right">Win %</th>
                      <th className="px-3 py-2.5 text-right">Suites</th>
                      <th className="px-3 py-2.5 text-right">Pts</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {visibleRows.map((row, idx) => {
                      const winPct = row.games ? Math.round((row.wins / row.games) * 100) : 0;
                      const rankBadge = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}`;
                      return (
                        <tr key={row.playerKey} className="hover:bg-slate-800/40 transition">
                          <td className="px-3 py-2.5 font-extrabold text-amber-300">{rankBadge}</td>
                          <td className="px-3 py-2.5 font-bold text-white">
                            {row.name}
                            {row.isAI && <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">AI</span>}
                          </td>
                          <td className="px-3 py-2.5 text-right font-bold text-emerald-300">{row.wins}</td>
                          <td className="px-3 py-2.5 text-right text-rose-300">{row.losses}</td>
                          <td className="px-3 py-2.5 text-right text-slate-400">{row.draws}</td>
                          <td className="px-3 py-2.5 text-right font-semibold text-amber-200">{winPct}%</td>
                          <td className="px-3 py-2.5 text-right text-sky-300">{row.suites}</td>
                          <td className="px-3 py-2.5 text-right font-extrabold text-amber-300">{row.points}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {recentMatches.length === 0 ? (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl text-center py-12 text-sm text-slate-400">
                No completed matches found yet.
              </div>
            ) : (
              recentMatches.map((m) => (
                <div key={m.id} className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-400">{m.dateLabel}</span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${
                        m.winnerTeam === 'A'
                          ? 'bg-amber-500/20 border-amber-400/60 text-amber-300'
                          : m.winnerTeam === 'B'
                            ? 'bg-sky-500/20 border-sky-400/60 text-sky-300'
                            : 'bg-slate-800 border-slate-700 text-slate-300'
                      }`}
                    >
                      {m.winnerTeam === 'DRAW' ? 'Draw' : `🏆 ${m.winnerLabel}`}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-2">
                      <div className="flex justify-between font-extrabold text-amber-300">
                        <span>Gold</span>
                        <span>{m.pointsA} pts ({m.setsA})</span>
                      </div>
                      <div className="text-[10px] text-slate-300 mt-1 truncate">{m.playersA.join(', ') || '—'}</div>
                    </div>
                    <div className="rounded-xl bg-sky-500/10 border border-sky-500/30 p-2">
                      <div className="flex justify-between font-extrabold text-sky-300">
                        <span>Cobalt</span>
                        <span>{m.pointsB} pts ({m.setsB})</span>
                      </div>
                      <div className="text-[10px] text-slate-300 mt-1 truncate">{m.playersB.join(', ') || '—'}</div>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}