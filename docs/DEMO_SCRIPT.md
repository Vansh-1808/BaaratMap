# Three-minute demo script

Record on the deployed app (https://main.d1bmjl27zv34cs.amplifyapp.com/) and **sign in first**: the video has to show AWS in use, and a QR link made without signing in will not open on a phone. Check the signed-in steps in `DEPLOYMENT.md` before recording. If they fail, record in local demo mode and **say so on screen** ("running in the browser; AWS backend not shown"). Use the fictional sample only. Show real numbers from the screen; do not quote numbers you did not see.

| Time | Show | Say (natural, not word for word) |
|---|---|---|
| 0:00–0:20 | Welcome → **Try a sample wedding**; guest counts | "A December wedding: 428 guests, 43 elders, 5 wheelchair users, an open gate and six heaters. Seating them by hand takes evenings — and it all breaks when RSVPs change on the day." |
| 0:20–0:45 | **Venue**: heat glow, the gate's cold zone, click a table to show its comfort breakdown and ♿✓ verified; toggle a heater off and on | "Each table gets a comfort estimate from heaters and the gate draught — an estimate, not a thermometer. Accessible tables only count once someone has checked the route on site." |
| 0:45–1:10 | **Rules**: the Hinglish line → Read wishes → "Dadi" asks *who?* → pick → approve | "Families say it like this. Bedrock reads only this text, never the guest list. 'Dadi' could be many people, so it asks instead of guessing. Nothing applies until I approve." |
| 1:10–1:35 | **Seating** → Generate; point at the run line (engine + ms), 428/428, 5/5 wheelchair, uncles' tables via search | "Every plan is checked by an independent validator. If something can't be met, a card says exactly why, and fixes are simulated before I apply them." |
| 1:35–2:15 | **Publish** → **Wedding day**: Heater failed + late family of 3 → Preview → two options, ringed tables, staff change list → Approve → Publish | "Heater down, a family arrives late. A fresh re-solve would move about 400 people. Minimum disruption moves only who it must — here's the change list for the staff." |
| (optional) | **Venue** → **Chairs in rows** → Generate | "The same wedding in rows for the pheras: everyone gets a row and chair number." |
| 2:15–2:35 | Phone: scan QR → table, directions, map; reload after republish | "Guests scan their household's QR and see only their own table from the published version — drafts never leak." |
| 2:35–2:55 | Architecture diagram; status badge / CloudWatch request id (only if deployed) | "Cognito, AppSync, Lambda, DynamoDB and Bedrock — with owner-only data and a public endpoint that can only answer one household's question." |
| 2:55–3:00 | Closing | "Every guest deserves a seat that feels like it was chosen for them." |

Rehearse once. Clear local data before recording. Mute notifications.
