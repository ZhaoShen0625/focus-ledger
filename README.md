# Focus Ledger

A study desk I built for my own job search in finance: a focus timer that keeps me honest, plus interactive lessons, an offline SQL lab, Python code puzzles and interview flashcards for the roles I am applying to (quant and risk, credit, data, corporate finance).

**Live app:** https://zhaoshen0625.github.io/focus-ledger/ (content is written in Chinese with the English terms used in interviews)

![Focus timer](docs/focus.png)

## What it does
**Focus**
- Pomodoro timer (25 / 5 / 15 minutes by default) tagged by topic: SQL, Python, Quant & Risk, Credit, and so on.
- Counts every time I switch away from the tab during a focus block, and tells me how long I was gone.
- Today's goal ring, a short task list that carries unfinished items forward, and a log of recent sessions.

**Learn: 10 interactive lessons**
Each lesson gives the idea in one sentence, a chart I can move with sliders, the line I would use in an interview, common mistakes and a short quiz.

| Track | Lessons |
|---|---|
| Quant & Risk | EWMA volatility, VaR and Expected Shortfall, Kupiec backtesting, Black-Scholes and the Greeks, Monte Carlo |
| Credit & Fixed Income | IFRS 9 expected credit loss, bond duration and convexity |
| Corporate Finance & Growth | LBO value bridge, cohort retention, NRR and GRR |
| Data & Modelling | Polynomial regression and overfitting |

![Options lesson](docs/lesson.png)

**Practise**
- **SQL lab:** 11 interview-style questions on practice tables (loans, customers, trades, prices), from `WHERE` to `ROW_NUMBER`, `LAG` and running totals. Queries run in the browser on a small SQL engine I wrote (`sqlmini.js`), so it works offline, checks answers automatically and explains errors in plain words.
- **Python code puzzles:** 7 Parsons problems (put shuffled lines in the right order) covering pandas, NumPy, VaR, Monte Carlo, backtesting and `sqlite3`, with a line-by-line explanation once solved.

![SQL lab](docs/sql.png)

**Interview cards:** 24 questions with key points and a model English answer, scheduled with Leitner boxes so cards I miss come back the next day.

**Progress:** XP for focus minutes, lessons, solved questions and card reviews, with levels named after a career ladder from Intern to Managing Director; a 16-week focus heatmap, time by topic, 12 badges, settings, and a JSON backup.

<img src="docs/mobile.png" width="300" alt="Mobile view">

## How it works
| File | Role |
|---|---|
| `finance.js` | Pure maths: normal CDF and inverse, historical and normal VaR/ES, EWMA, Kupiec test, Black-Scholes and Greeks, Monte Carlo, bond duration and convexity, ECL, LBO bridge, cohort retention, polynomial fitting |
| `sqlmini.js` | A small SQL engine: CTEs, joins, `GROUP BY`/`HAVING`, `CASE`, subqueries, window functions (`ROW_NUMBER`, `RANK`, `LAG`, `LEAD`, running `SUM`/`AVG`), and a result checker |
| `core.js` | Streaks, heatmap, XP and levels, badges, flashcard scheduling and timer maths, with no DOM |
| `content.js`, `data.js` | Lessons, questions, puzzles, cards and practice tables |
| `charts.js` | Lightweight SVG charts |
| `app.js` | Interface; state is saved in `localStorage` |
| `sw.js`, `manifest.webmanifest` | Works offline and can be added to a phone's home screen |

No frameworks and no build step: plain HTML, CSS and JavaScript. All data stays in the browser.

## Run and test
```bash
python -m http.server 8000          # then open http://localhost:8000
node --test tests/core.test.js      # 8 tests: finance maths, SQL engine, streaks, scheduling, content checks
```
The finance tests check textbook values: a Black-Scholes call of 10.45 for S = K = 100, σ = 20%, r = 5%, T = 1; put-call parity; a par bond's Macaulay duration of 8.11; and a Kupiec statistic of 3.56 for 6 exceptions in 250 days.

The practice tables are made up for practice; they are not real customers or trades.
