# Shaadi Seating Solver: project write-up

## Inspiration
Every December our families go to at least three weddings. The seating chart always gets made the night before, on paper. The grandparents end up by the gate in the cold wind, a wheelchair gets squeezed between chairs, and somebody seats two uncles who haven't spoken since 2009 at the same table. Then a family of five confirms at 11 pm and the chart has to be redone.

The issue isn't a missing spreadsheet. It's a constraint problem with hundreds of guests and rules that only exist in people's heads. We wanted a tool where a family member can type those rules the way they'd say them and get a seating plan that works.

## What it does
Shaadi Seating Solver turns a guest list, a hall layout and plain-English wishes into an optimised seating plan:

- **Winter-aware.** Tables are marked *warm*, *normal* or *draughty* (by the entrance or open side). Elders and anyone with a "keep warm" wish are kept out of draughty tables.
- **Accessible.** Wheelchair users take two seats' worth of space and only go to aisle tables with room for the chair.
- **Plain-English rules.** "Keep Ramesh uncle and Suresh uncle apart", "Dadi near the stage" and "Seat Rohan with Aarav" are turned into structured rules by **Amazon Bedrock (Nova Lite)**. It understands Indian honorifics, and if a name matches several guests it asks rather than guessing.
- **Honest reports.** If something can't be met, it says so: "Kapoor family (16) is bigger than one table, seated across T1, T2, T5", or "3 guests could not be seated, add a table". Hard rules are never broken quietly.
- **Last-minute RSVPs.** Re-solving keeps everyone else where they were and only moves the few guests it has to. Moved guests are highlighted so the printed chart only needs a small fix.
- Save plans to DynamoDB, export a CSV for the caterer, or print the hall chart.

## How we built it
- **Frontend:** React + TypeScript (Vite), hosted on **AWS Amplify Hosting**.
- **Backend:** **AWS Amplify Gen 2**. The whole backend is defined in TypeScript: an **AWS AppSync** GraphQL API, **Amazon DynamoDB** for saved plans, and two **AWS Lambda** functions.
  - `solve-seating` runs the optimiser.
  - `parse-rules` calls **Amazon Bedrock** through the Converse API, then checks the model's JSON so it can only refer to real guest IDs.
- **Optimiser (our own, no solver library):**
  - Hard rules (capacity, wheelchair access, keep-apart) carry a large penalty. Soft rules (warm spots, near stage, families together, VIPs, not moving people when re-solving) are weighted.
  - It starts with a greedy placement and improves it with **simulated annealing**. The steps are single moves, swaps, and *family block moves* that bring a whole family to one table.
  - Cost changes are computed incrementally, so 430 guests and about 600,000 steps take roughly 0.2 seconds.
  - A final polish uses *eviction moves*, which seat someone at a full table and move the cheapest-to-move person out. This is what makes wheelchair placements and late arrivals work.
- The same solver code runs in Lambda and in the browser, so the app works offline and falls back gracefully if the cloud call fails.

## Challenges
- **Wheelchairs break simple swaps.** A wheelchair user needs two seats, so swapping them with one person overflows the table. Eviction moves fixed this.
- **Big families.** A 16-person family can't fit at a 10-seat table. Pairwise "together" weights normalised by table size keep them on two or three tables instead of six.
- **Stability vs. quality when re-solving.** Re-running the optimiser from scratch reshuffles the whole hall. Making "moved from previous table" a cost turned that into a trade-off we can tune.
- **LLM safety.** The model could invent guest IDs. Every rule it returns is validated against the guest list, and anything it can't resolve is shown to the user.

## What we learned
How to turn messy social rules into an optimisation model, how to choose penalty weights so explicit wishes beat defaults, and how quickly Amplify Gen 2 gets a typed full-stack app onto AWS.

## What's next
Drag-and-drop overrides with pinned guests, diet-aware tables (Jain / veg / no onion-garlic) for caterers, WhatsApp "your table is T12" messages, and seat-level placement.

## Built with
AWS Amplify Gen 2 · AWS AppSync · AWS Lambda · Amazon DynamoDB · Amazon Bedrock (Nova Lite) · React · TypeScript · Vite
