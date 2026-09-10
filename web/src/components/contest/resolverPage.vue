<template>
  <div class="resolver-page" tabindex="0" aria-label="比赛滚榜">
    <div class="rsv-header">
      <div class="rsv-title">{{ title }} — 滚榜</div>
      <div class="rsv-controls" role="toolbar" aria-label="滚榜控制">
        <el-button-group>
          <el-button :disabled="!history.length" title="回退（左方向键）" aria-label="回退" @click="stopAuto(); back()">
            <el-icon><RefreshLeft /></el-icon>
          </el-button>
          <el-button type="primary" :disabled="finished || !!error" title="下一步（空格或右方向键）" aria-label="下一步" @click="stopAuto(); step()">
            <el-icon><ArrowRight /></el-icon>
          </el-button>
          <el-button :type="autoPlaying ? 'success' : ''" :disabled="finished || !!error"
            title="自动播放（A）" :aria-label="autoPlaying ? '暂停自动播放' : '开始自动播放'" @click="toggleAuto">
            <el-icon><VideoPlay /></el-icon>
          </el-button>
          <el-button :disabled="autoMs >= 5000" title="减慢自动播放" aria-label="减慢自动播放" @click="setSpeed(200)">
            <el-icon><Remove /></el-icon>
          </el-button>
          <el-button :disabled="autoMs <= 300" title="加快自动播放" aria-label="加快自动播放" @click="setSpeed(-200)">
            <el-icon><Plus /></el-icon>
          </el-button>
          <el-button title="退出滚榜（Esc）" aria-label="退出滚榜" @click="exit">
            <el-icon><Close /></el-icon>
          </el-button>
        </el-button-group>
        <span v-if="autoPlaying" class="rsv-speed" aria-live="polite">{{ (autoMs / 1000).toFixed(1) }}s</span>
        <el-tag v-if="finished" type="success" effect="dark">滚榜完成</el-tag>
      </div>
    </div>

    <div v-if="error" class="rsv-error">{{ error }}</div>

    <div v-else class="rsv-board ui-card ui-page-card">
      <div class="rsv-row rsv-head-row">
        <div class="rsv-rank">#</div>
        <div class="rsv-name">{{ '选手' }}</div>
        <div class="rsv-solved">过题</div>
        <div class="rsv-penalty">罚时</div>
        <div v-for="idx in problemIdxs" :key="'h' + idx" class="rsv-cell">{{ idx }}</div>
      </div>
      <transition-group tag="div" name="rsv">
        <div v-for="(row, i) in rows" :key="row.key" class="rsv-row"
          :class="{ focus: i === cursor && !finished, locked: row.locked, champion: finished && i === 0 }">
          <div class="rsv-rank">{{ i + 1 }}</div>
          <div class="rsv-name" :title="row.name">{{ row.name }}</div>
          <div class="rsv-solved">{{ row.solved }}</div>
          <div class="rsv-penalty">{{ fmtPenalty(row.penalty) }}</div>
          <div v-for="idx in problemIdxs" :key="row.key + '-' + idx" class="rsv-cell"
            :class="cellClass(row.cells[idx])">
            <template v-if="!row.cells[idx]">·</template>
            <template v-else-if="row.cells[idx].state === 'pending'">
              ?{{ row.cells[idx].pendingCount }}
            </template>
            <template v-else-if="row.cells[idx].state === 'ac' || row.cells[idx].state === 'revealed-ac'">
              +{{ row.cells[idx].tries || '' }}
              <span class="cell-time">{{ row.cells[idx].timeMin }}</span>
            </template>
            <template v-else>-{{ row.cells[idx].tries }}</template>
          </div>
        </div>
      </transition-group>
    </div>

    <div v-if="finished && rows.length" class="rsv-champion-banner">
      🏆 冠军：{{ rows[0].name }} — {{ rows[0].solved }} 题 / {{ fmtPenalty(rows[0].penalty) }}
    </div>
  </div>
</template>

<script>
import axios from 'axios';

// ============================================================================
// ICPC 滚榜。数据一次性来自 getResolverData（sealed + pendingCells + final），
// 之后是纯本地状态机：光标从末位行开始，逐格揭示 → 名次上浮（FLIP 动画）→
// 行定格 → 光标上移。计分只做加法（addPenalty 由服务端算好），logic 回归
// 保证 sealed+pendingCells 推导结果与终榜一致。
// ============================================================================

export default {
  name: 'resolverPage',
  data() {
    return {
      cid: 0,
      title: '',
      error: '',
      problemIdxs: [],
      rows: [],
      cursor: -1,
      finished: false,
      history: [],
      autoPlaying: false,
      autoTimer: null,
      autoMs: 1200,
      pendingByKey: {},
    };
  },
  methods: {
    fmtPenalty(sec) {
      const m = Math.floor((Number(sec) || 0) / 60);
      return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
    },
    cellClass(cell) {
      if (!cell) return 'none';
      return {
        pending: cell.state === 'pending',
        ac: cell.state === 'ac',
        'revealed-ac': cell.state === 'revealed-ac',
        fail: cell.state === 'fail' || cell.state === 'revealed-fail',
        'first-blood': !!cell.firstBlood,
      };
    },
    load() {
      axios.post('/api/contest/getResolverData', { cid: this.cid }).then(res => {
        const payload = res.data || {};
        const d = payload.data;
        if (!d) throw new Error(payload.message || '加载滚榜数据失败');
        this.title = d.title || this.title;
        this.problemIdxs = Object.keys(d.problems).map(Number).sort((a, b) => a - b);
        this.pendingByKey = {};
        for (const c of d.pendingCells) {
          if (!this.pendingByKey[c.key]) this.pendingByKey[c.key] = [];
          this.pendingByKey[c.key].push(c);
        }
        for (const k of Object.keys(this.pendingByKey)) {
          this.pendingByKey[k].sort((a, b) => a.idx - b.idx);
        }
        this.rows = d.sealed.map(r => {
          const cells = {};
          for (const idx of Object.keys(r.detail)) {
            const c = r.detail[idx];
            if (c.masked) {
              cells[idx] = { state: 'pending', pendingCount: c.masked, tries: c.tries || 0 };
            } else if (c.ac) {
              cells[idx] = { state: 'ac', tries: c.tries || 0, timeMin: Math.floor(c.time / 60), firstBlood: !!c.firstBlood };
            } else if (c.tries) {
              cells[idx] = { state: 'fail', tries: c.tries };
            }
          }
          return {
            key: r.key, name: r.user.name, uid: r.user.uid,
            solved: r.solved, penalty: r.penalty, submitted: r.submitted,
            cells, locked: false,
          };
        });
        this.cursor = this.rows.length - 1;
        this.finished = !this.rows.length;
        this.history = [];
        document.title = `滚榜 — ${this.title || this.cid}`;
      }).catch(err => {
        const detail = err && err.response && err.response.data && err.response.data.message;
        this.error = detail || (err && err.message) || '加载滚榜数据失败';
      });
    },
    snapshot() {
      this.history.push(JSON.stringify({ rows: this.rows, cursor: this.cursor, finished: this.finished }));
      if (this.history.length > 5000) this.history.shift();
    },
    // ACM 比较器（与服务端 comparators.acm 一致）；只对未定格前缀排序
    resort() {
      const lockedTail = this.rows.slice(this.cursor + 1); // 已定格（含更下方）
      const head = this.rows.slice(0, this.cursor + 1);
      head.sort((a, b) => {
        if (a.solved !== b.solved) return b.solved - a.solved;
        if (a.penalty !== b.penalty) return a.penalty - b.penalty;
        if (a.submitted !== b.submitted) return b.submitted - a.submitted;
        return a.uid - b.uid;
      });
      this.rows = head.concat(lockedTail);
    },
    step() {
      if (this.finished || this.error) return;
      this.snapshot();
      const row = this.rows[this.cursor];
      const queue = this.pendingByKey[row.key] || [];
      const nextIdx = this.problemIdxs.find(idx =>
        row.cells[idx] && row.cells[idx].state === 'pending');
      if (nextIdx !== undefined) {
        const cellInfo = queue.find(c => c.idx === nextIdx);
        const cell = row.cells[nextIdx];
        // 只有封榜期提交的选手也要参与 submitted tie-break；
        // 无论该格最终 AC 还是 Fail，揭示后都已确认“有提交”。
        row.submitted = true;
        if (cellInfo && cellInfo.finalOutcome === 'ac') {
          row.cells[nextIdx] = {
            state: 'revealed-ac', tries: cellInfo.finalTries,
            timeMin: Math.floor(cellInfo.acTime / 60), firstBlood: cellInfo.firstBlood,
          };
          row.solved += 1;
          row.penalty += cellInfo.addPenalty;
          this.resort();
        } else {
          row.cells[nextIdx] = { state: 'revealed-fail', tries: cellInfo ? cellInfo.finalTries : cell.tries + cell.pendingCount };
          this.resort();
        }
        return;
      }
      // 该行无待揭示 → 定格，光标上移
      row.locked = true;
      this.cursor -= 1;
      if (this.cursor < 0) {
        this.finished = true;
        this.stopAuto();
      }
    },
    back() {
      const snap = this.history.pop();
      if (!snap) return;
      const s = JSON.parse(snap);
      this.rows = s.rows;
      this.cursor = s.cursor;
      this.finished = s.finished;
    },
    toggleAuto() {
      if (this.autoPlaying) return this.stopAuto();
      this.autoPlaying = true;
      this.autoTimer = setInterval(() => this.step(), this.autoMs);
    },
    stopAuto() {
      this.autoPlaying = false;
      if (this.autoTimer) { clearInterval(this.autoTimer); this.autoTimer = null; }
    },
    setSpeed(delta) {
      this.autoMs = Math.min(5000, Math.max(300, this.autoMs + delta));
      if (this.autoPlaying) { this.stopAuto(); this.toggleAuto(); }
    },
    exit() {
      this.stopAuto();
      this.$router.push(`/contest/${this.cid}?tab=rank`);
    },
    onKey(e) {
      const target = e.target;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target.tagName))) return;
      if (e.key === ' ' || e.key === 'ArrowRight') { e.preventDefault(); this.stopAuto(); this.step(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); this.stopAuto(); this.back(); }
      else if (e.key === 'a' || e.key === 'A') { e.preventDefault(); this.toggleAuto(); }
      else if (e.key === '+' || e.key === '=') this.setSpeed(-200);
      else if (e.key === '-') this.setSpeed(200);
      else if (e.key === 'Escape') this.exit();
    },
  },
  mounted() {
    this.cid = this.$route.params.cid;
    this.title = this.$route.query.title || `比赛 #${this.cid}`;
    this.load();
    window.addEventListener('keydown', this.onKey);
  },
  beforeUnmount() {
    window.removeEventListener('keydown', this.onKey);
    this.stopAuto();
  },
};
</script>

<style scoped>
.resolver-page {
  position: fixed;
  inset: 0;
  z-index: 3000;
  background: #ffffff;
  color: var(--oj-text);
  overflow-y: auto;
  padding: 20px 4vw 60px;
  outline: none;
  font-variant-numeric: tabular-nums;
}

.rsv-header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 18px;
}

.rsv-title {
  font-size: 26px;
  font-weight: 700;
}

.rsv-controls {
  display: flex;
  gap: 10px;
  color: var(--oj-muted);
  font-size: 13px;
  align-items: center;
}

.rsv-speed {
  min-width: 34px;
  font-variant-numeric: tabular-nums;
}

.rsv-error {
  margin-top: 15vh;
  text-align: center;
  font-size: 20px;
  color: #c83c3c;
}

.rsv-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 8px;
  margin-bottom: 4px;
  background: #f8faff;
  transition: background 0.3s, box-shadow 0.3s;
}

.rsv-board {
  max-width: 100%;
  padding-bottom: 6px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  -webkit-overflow-scrolling: touch;
}

.rsv-board .rsv-row,
.rsv-board > div {
  min-width: max-content;
}

.rsv-head-row {
  background: transparent;
  color: var(--oj-muted);
  font-size: 13px;
}

.rsv-row.focus {
  background: #eef3ff;
  box-shadow: 0 0 0 2px var(--el-color-primary) inset;
}

.rsv-row.locked {
  opacity: 0.85;
}

.rsv-row.champion {
  background: linear-gradient(90deg, #fff3cc, #f8faff);
  box-shadow: 0 0 0 2px #d29922 inset;
}

/* FLIP 行位移动画 */
.rsv-move {
  transition: transform 0.6s cubic-bezier(0.22, 1, 0.36, 1);
}

.rsv-rank {
  width: 44px;
  font-weight: 700;
  font-size: 17px;
}

.rsv-name {
  flex: 1 1 160px;
  min-width: 120px;
  max-width: 300px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}

.rsv-solved {
  width: 52px;
  text-align: center;
  font-size: 18px;
  font-weight: 800;
}

.rsv-penalty {
  width: 70px;
  text-align: center;
  color: var(--oj-muted);
}

.rsv-cell {
  flex: 0 0 72px;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border-radius: 6px;
  font-weight: 700;
  color: #484f58;
}

.rsv-cell .cell-time {
  font-size: 11px;
  font-weight: 400;
  opacity: 0.8;
}

.rsv-cell.pending {
  background: #fff5d6;
  color: #956900;
}

.rsv-cell.ac {
  background: #eaf8ef;
  color: #218847;
}

.rsv-cell.revealed-ac {
  background: #1a7f37;
  color: #fff;
  animation: rsv-flash 0.7s ease;
}

.rsv-cell.fail {
  background: #fff0f0;
  color: #c83c3c;
}

.rsv-cell.first-blood {
  box-shadow: 0 0 0 2px var(--el-color-primary) inset;
}

@keyframes rsv-flash {
  0% { transform: scale(1); filter: brightness(2.2); }
  50% { transform: scale(1.12); }
  100% { transform: scale(1); filter: brightness(1); }
}

.rsv-champion-banner {
  position: sticky;
  bottom: 18px;
  margin-top: 24px;
  text-align: center;
  font-size: 24px;
  font-weight: 800;
  padding: 16px;
  border-radius: 12px;
  background: linear-gradient(90deg, #6e5400, #d29922, #6e5400);
  color: #493500;
  box-shadow: 0 8px 30px rgba(210, 153, 34, 0.35);
}

@media (max-width: 768px) {
  .resolver-page {
    padding: calc(12px + env(safe-area-inset-top)) max(10px, env(safe-area-inset-right))
      calc(28px + env(safe-area-inset-bottom)) max(10px, env(safe-area-inset-left));
  }

  .rsv-header {
    align-items: stretch;
    flex-direction: column;
    margin-bottom: 12px;
  }

  .rsv-controls {
    justify-content: space-between;
  }

  .rsv-controls .el-button-group {
    display: flex;
    flex: 1;
  }

  .rsv-controls .el-button {
    flex: 1;
    min-width: 42px;
    min-height: 44px;
    padding-inline: 10px;
  }

  .rsv-row {
    padding-inline: 8px;
  }

  .rsv-cell { flex-basis: 52px; }
  .rsv-title { font-size: 19px; }

  .rsv-champion-banner {
    bottom: max(10px, env(safe-area-inset-bottom));
    padding: 12px;
    font-size: 18px;
  }
}
</style>
