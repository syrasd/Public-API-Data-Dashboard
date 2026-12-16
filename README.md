# PokeDash: Live Data Dashboard using PokéAPI

**Course:** Web Technologies
**Student:** Syed Shafia Haider | **Roll No:** 24L-0057 | Qarshi University, Lahore
**Assignment:** Develop a data dashboard using an accessible public API to handle live data retrieval, filtering, and visual presentation.

---

## 1. Project Overview

PokeDash is a single-page dashboard that retrieves Pokémon data **live** from the public [PokéAPI](https://pokeapi.co/). It refreshes itself **automatically every minute** and lets the user explore the data through filters, summary cards, charts, and a **popup with full details and a comparison tool**. It is built with plain **HTML5, CSS3 and vanilla JavaScript** (no framework), plus **Chart.js** for the charts.

## 2. Why PokéAPI?

| Requirement | How PokéAPI fits |
|---|---|
| Accessible public API | Free, open, well documented, **no API key or signup** |
| Browser friendly | Supports CORS, so `fetch()` works directly from front-end JavaScript |
| Filterable data | Types, six base stats, height, weight, abilities, IDs, names |
| Chart friendly | Numeric stats (HP, Attack, Defense, etc.) suit bar, radar and doughnut charts |
| Reliable | Stable, widely used API with a consistent JSON structure |

## 3. API Endpoint Used

| Endpoint | Purpose |
|---|---|
| `GET https://pokeapi.co/api/v2/pokemon/{id}` | Full details of one Pokémon |

Fields kept from each response (everything else is discarded to keep memory and cache small):

- `id`, `name`, `height`, `weight`, `base_experience`
- `types[].type.name`
- `stats[].base_stat` for HP, Attack, Defense, Special Attack, Special Defense, Speed
- `abilities[].ability.name`
- `sprites.other["official-artwork"].front_default` (image)

## 4. Requirement Checklist

### 4.1 Live data retrieval
- Data is fetched at runtime with `fetch()` and `async/await`.
- Requests are sent in **parallel batches of 20** using `Promise.all`, so 50 to 151 Pokémon load in a few seconds instead of one by one.
- A **progress bar** and status text show loading progress on the first load.
- **Automatic refresh every 1 minute**, with no button to press:
  - It runs silently in the background: no loading bar, and the user's filters, scroll position and open popup are not disturbed.
  - The screen is **redrawn only if the data actually changed**.
  - Requests use `cache: "no-cache"`, so the browser asks the server "has this changed?" and an unchanged Pokémon costs only a tiny reply.
  - Only one refresh runs at a time (no overlap), and refreshing **pauses while the browser tab is hidden** and resumes when the user returns.
  - The header line shows *"Live · auto-refresh every 1 min · last updated hh:mm:ss"*.
- **Error handling:** if the API is unreachable, a clear message is shown and the dashboard **retries automatically** after 15 seconds. During a failed refresh the last loaded data stays on screen.
- **Caching:** results are saved in `localStorage` (24 hour limit) for an instant first paint on the next visit. The dashboard then checks PokéAPI for updates straight away.

### 4.2 Filtering
| Filter | Type |
|---|---|
| Search by name or ID | Live text search (debounced, waits until typing pauses) |
| Type (fire, water, grass...) | Dropdown, built dynamically from the loaded data |
| Minimum total stats | Range slider |
| Sort by ID / name / total / any single stat | Dropdown |
| Ascending / descending | Dropdown |
| Number of Pokémon to load (30 / 50 / 100 / 151) | Dropdown |
| Reset filters | Button |

All filters update the cards, summary cards and charts **instantly** without reloading the page.

### 4.3 Visual presentation
1. **Summary cards (KPIs):** Pokémon shown, average total stats, strongest, fastest.
2. **Horizontal bar chart:** Top 10 Pokémon by any chosen stat, coloured by primary type.
3. **Doughnut chart:** Type distribution of the filtered Pokémon.
4. **Pokémon cards:** official artwork, type badges and mini stat bars.
5. **Details popup:** clicking any card opens a popup **right where the user is on the page**, so there is no need to scroll back up. It shows:
   - artwork, types, height, weight, base experience, abilities
   - the six base stats as bars, plus the total
   - a **radar chart** of the stats
   - an **"Add to comparison"** button: add up to 3 Pokémon, then open another one to see their radar shapes overlap
   - the popup closes with the × button, the **Esc** key, or a click on the dark background

### 4.4 Quality features
- **Designed for 1920 x 1080** with smaller, compact text. All sizes use `rem`, and the root font size scales with the screen width (`clamp()`), so the whole layout stays proportional on laptops, tablets and phones.
- **Responsive design:** CSS Grid with `auto-fit`, media queries at 1000px, 700px and 480px, and no horizontal scrolling at any width (tested at 1920, 1366 and 390 pixels wide).
- **Semantic HTML5:** `header`, `main`, `section`, `article`, `footer`, native `<dialog>` element, proper heading order.
- **Accessibility:** labelled form controls, `aria-live` status messages, `role="alert"` for errors, `alt` text, `aria-label` on charts and buttons, visible keyboard focus. The `<dialog>` traps keyboard focus and closes with Esc.
- **Security:** API text is escaped before being inserted into the page (`esc()` function).

## 5. Performance Measures

| Measure | Benefit |
|---|---|
| Parallel batches with `Promise.all` | Fast loading |
| Only missing Pokémon fetched (cache) | Fewer requests when switching 50 to 151 |
| Revalidating refresh (`no-cache`) | Unchanged data costs almost nothing |
| Redraw only if data changed | No flicker, no wasted work |
| Refresh pauses in hidden tabs, no overlapping refreshes | No background load when nobody is looking |
| Charts updated in place (`chart.update`) instead of rebuilt | Smooth filtering |
| Popup radar chart created only while the popup is open | Fewer charts alive at once |
| Debounced search, one slider update per frame | No lag while typing or dragging |
| `loading="lazy"` images, `content-visibility: auto` on cards | Smooth scrolling with 151 cards |

## 6. Project Structure

```
pokedash/
├── index.html    # page structure (semantic HTML5, popup <dialog>)
├── style.css     # dark theme, rem-based sizing, responsive rules
├── script.js     # data layer, auto-refresh, filters, rendering, popup, charts
└── README.md     # this report
```

## 7. How the Code Works

`script.js` is organised into seven sections:

1. **Data layer:** `fetchPokemon()` calls the API and `normalize()` keeps only the needed fields. `fetchMany()` fetches in batches. `loadPokemon()` does the first load (using saved data where possible), and `backgroundRefresh()` does the silent minute-by-minute refresh.
2. **UI state:** loading bar, error message, last updated time.
3. **Filtering and sorting:** `applyFilters()` reads every control, filters with `Array.filter`, sorts with `Array.sort`, then re-renders.
4. **Rendering:** builds the KPI cards, Pokémon cards and the two dashboard charts.
5. **Popup:** `openModal()` shows the native `<dialog>`, and `renderModal()` fills in the details, comparison chips and radar chart.
6. **Events:** input listeners for filters, one delegated click listener for the card grid, and handlers for the popup.
7. **Start:** `init()` sets chart defaults, attaches events and loads the first batch of data.

**Data flow:**

```
Page opens → init() → loadPokemon()
   → read localStorage → fetch only missing Pokémon (Promise.all batches)
   → normalize + save → state.all → applyFilters() → render
   → timer: every 60 s → backgroundRefresh()
        → re-check all loaded Pokémon (no-cache) → redraw only if changed
User changes a filter → applyFilters() → state.view → render KPIs, cards, charts
User clicks a card → openModal(id) → popup with details + radar chart
```

## 8. How to Run

1. Keep `index.html`, `style.css` and `script.js` in the same folder.
2. Open `index.html` in a browser (Chrome, Edge or Firefox). **An internet connection is required** for PokéAPI and the Chart.js CDN.
3. Optional: use VS Code **Live Server** for auto-reload while editing.

## 9. Testing Checklist

| Test | Expected result |
|---|---|
| Open page | Progress bar, then cards, KPIs and charts appear |
| Header | Shows only "PokeDash", with no buttons |
| Reload page | Saved data appears instantly, then the page checks for updates |
| Wait 1 minute | "last updated" time changes by itself, with no loading bar or flicker |
| Search "pika" or "25" | Matching Pokémon only; charts update |
| Type = Fire | Only fire Pokémon; doughnut updates |
| Min total slider = 500 | Only strong Pokémon remain |
| Sort Attack, Descending | Highest attack first |
| Filters that match nothing | "No Pokémon match your filters" message |
| Scroll to the bottom and click a card | Popup opens in the middle of the screen, with no scrolling needed |
| Press Esc, click ×, or click the dark background | Popup closes |
| Add 2 Pokémon to the comparison | Radar chart shows overlapping coloured shapes |
| Turn off the internet | Red error message, then it recovers by itself when the internet returns |
| Resize to phone width | Layout stacks; popup becomes full width and scrolls inside itself |

## 10. Challenges and Solutions

| Challenge | Solution |
|---|---|
| The list endpoint returns only names and URLs, so stats need one request per Pokémon | Fetch details in parallel batches with `Promise.all` |
| Refreshing every minute could be slow and unfair to a free API | Revalidating requests, silent redraw only on change, pause in hidden tabs, no overlap |
| User changing the load count during a refresh | A `loadToken` counter makes outdated responses be ignored |
| Charts duplicating or being slow when rebuilt | Create once and update the data in place |
| Popup chart getting a wrong size | Chart is drawn only after the popup is visible, and destroyed when it closes |
| Dynamic buttons (compare, remove) do not exist at page load | Event delegation on their parent containers |
| Unsafe text in `innerHTML` | `esc()` function escapes special characters |

## 11. Limitations and Future Improvements

- PokéAPI data changes rarely, so "live" means fetched live at runtime and re-checked every minute. Most refreshes will find nothing new.
- Only Generation 1 (151) is offered to keep loading fast.
- Possible upgrades: all generations with pagination, ability and move filters, a table view, a light/dark theme toggle, exporting filtered results as CSV.

## 12. Technologies

HTML5 (`<dialog>`) · CSS3 (Grid, Flexbox, variables, `clamp()`, rem units) · JavaScript ES6+ (fetch, async/await, Promise.all, timers, localStorage, DOM events) · Chart.js 4

## 13. References

- PokéAPI documentation: https://pokeapi.co/docs/v2
- Chart.js documentation: https://www.chartjs.org/docs/latest/
- MDN Web Docs: Fetch API, `<dialog>`, localStorage, ARIA
