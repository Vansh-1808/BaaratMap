# 3-minute demo video script

Record at 1440p or 1080p with the browser at about 90% zoom. Use the deployed Amplify URL so the badge shows "Connected to AWS". Keep the voiceover natural; this is a guide, not something to read word for word.

| Time | On screen | Say |
|---|---|---|
| 0:00–0:20 | Title slide or app header | "December means wedding season, and every wedding has the same last-night panic: 400 guests, grandparents by the cold entrance, a wheelchair squeezed between chairs, and two uncles who must *not* share a table. This is Shaadi Seating Solver." |
| 0:20–0:40 | Click **Load sample wedding**, scroll the guest list | "Here's a real-sized guest list: 428 attending, with families, elders, VIPs, kids and wheelchair users. You can upload your own CSV too." |
| 0:40–1:00 | **Hall** tab: show warm / draughty colours, click a table | "The hall has the stage at the front and the entrance at the back, where the December wind comes in, so those tables are marked draughty. Aisle tables are wheelchair accessible. You can click any table to change it." |
| 1:00–1:30 | **Rules** tab: show the four wishes, click **Understand rules** | "Families don't write rules in JSON, they say 'keep Ramesh uncle and Suresh uncle apart'. Amazon Bedrock turns that into structured rules. It knows 'uncle' is an honorific, and if a name could be several people it asks instead of guessing." |
| 1:30–2:00 | Click **Solve seating**. Point at stats, then search "Kamath" | "One click, and 428 guests are seated in about 200 milliseconds on AWS Lambda. Zero hard problems: every wheelchair is at an accessible table, grandparents are in the warm zone near the stage, and the two Kamath uncles are at different tables." |
| 2:00–2:15 | Report panel | "It's honest about compromises. The 16-member Kapoor family can't fit at one 10-seat table, so it tells you exactly where they are." |
| 2:15–2:40 | Guests tab: add "Mohan Bhat" and "Leela Bhat" (same family), set one family to **No**, click **Re-solve, keep seats stable**, search "Bhat (Late)" | "Now the classic: a couple confirms the night before and another family cancels. Re-solve keeps everyone else where they were. Only the people who had to move are highlighted, so the printed chart needs a tiny fix, not a redo." |
| 2:40–2:55 | Quick architecture diagram (README) | "Under the hood: Amplify Gen 2 hosting, AppSync and DynamoDB for saved plans, Lambda for our simulated-annealing optimiser, and Bedrock Nova for the language understanding." |
| 2:55–3:00 | Save plan / Export CSV | "Save it, export it for the caterer, print it. Warm grandparents, happy uncles. Thank you!" |

**Tips**
- Do one full rehearsal first. Keep the sample loaded so nothing is slow on camera.
- Mute notifications, and hide the bookmarks bar.
- If Bedrock isn't enabled, the built-in parser still works. In that case just say "rules are parsed", not "Bedrock".
