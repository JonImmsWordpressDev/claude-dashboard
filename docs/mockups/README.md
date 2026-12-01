# Dashboard UI mockups (#18)

Four static directions for a new dashboard look. They are not wired to the
server: every control is for show and the content is the demo data from
`lib/demo.js` (Acme Storefront, Blog Engine, Data Pipeline and so on). Each
file is self-contained (inline CSS, no fonts or network requests), with light
and dark themes: it follows the system, or use the Auto / Light / Dark switch,
or add `?theme=dark` to the URL. All four also stack to one column on a phone.

Pick one (or mix parts, for example "B with D's timeline") on #18 and a later
change builds it into `public/index.html`.

## A. Lanes (`a-lanes.html`)

Status first. Live sessions sit in three lanes, **Needs you**, **Working**,
**Done today**, so the left column is your to-do list. Cards show the question
or the command awaiting approval, task progress, subagents, context and cost,
with the terminal button right on the card. Usage meters live in the header;
unpushed work is one strip at the bottom.

![Lanes, dark](shots/a-lanes-dark.png)
![Lanes, light](shots/a-lanes-light.png)

## B. Sidebar (`b-sidebar.html`)

Calm app layout. A left sidebar with views (Home, Live, Recent, Usage, Catch
up) and your projects with counts; the home page has four KPI cards (session
and weekly limits as rings, budget, 7-day spend sparkline), live sessions as
compact rows with a context bar, and a project table with git state, an
activity sparkline and cost.

![Sidebar, light](shots/b-sidebar-light.png)
![Sidebar, dark](shots/b-sidebar-dark.png)

## C. Bento (`c-bento.html`)

The most visual one. A tile grid: a large "Live now" tile, gradient rings for
the session and weekly limits, a bar chart of spend per day against the budget,
unpushed work, model mix, the catch-up feed and top projects.

![Bento, dark](shots/c-bento-dark.png)
![Bento, light](shots/c-bento-light.png)

## D. Timeline (`d-timeline.html`)

Your day on one clock. A swimlane per project shows every session from today
as a bar, with time spent waiting on you hatched in red and a "now" line; live
session cards below; an inbox rail on the right with questions, permission
requests, stuck sessions and budget alerts, then unpushed work.

![Timeline, light](shots/d-timeline-light.png)
![Timeline, dark](shots/d-timeline-dark.png)
