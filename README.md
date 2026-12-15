# California Wildfire Recovery

🥈 Won 2nd place overall at the Anthropic x Sim Hackathon (Dec 2026).

Which neighborhoods might need help first after a wildfire? California Wildfire Recovery brings building inspections, fire boundaries and nearby community services together on one map. Choose a fire to explore the damage estimates and see a draft recovery plan.

**[Explore California wildfires](https://wildfire-recovery-five.vercel.app/)**

![Search for a California wildfire by name, county or year](docs/screenshots/search.jpg)

## Explore a fire

1. **Find a fire.** Search by name, county or year. Try the Eaton Fire in Los Angeles County in 2025. Analysis is available for fires with published CAL FIRE building inspections.
2. **Follow the analysis.** Watch the map as the tool checks for missing information, mismatched names and misplaced buildings. A typical run takes about two minutes.
3. **Review the plan.** See which areas the tool prioritizes for searches and power restoration. Open the draft field assignments, damage assessment forms and text alerts.

| Recovery plan | How the tool reached its conclusions |
| --- | --- |
| ![Draft recovery documents available for review](docs/screenshots/plan.jpg) | ![Steps in the analysis and the checks performed along the way](docs/screenshots/how-it-worked.jpg) |

## Read the field map

Zoom in to compare estimated building damage with the fire boundary. Nearby schools, hospitals and care homes provide context for the suggested priorities. Select an area to explore the work assigned there.

![Field map showing buildings, priority areas and nearby facilities](docs/screenshots/field-map.jpg)

## How accurate are the estimates?

The tool compares its estimates with CAL FIRE inspection records. The **Score** tab lets you compare analyses of the same fire with and without lessons from earlier runs. Those lessons can help the tool recognize recurring data problems.

![Comparison of two analyses of the same fire](docs/screenshots/score.jpg)

This project is a demonstration. Estimates can be wrong, and draft plans and alerts have no official standing. For current incidents and evacuation information, follow [CAL FIRE](https://www.fire.ca.gov/incidents) and local authorities.

## Data and team

The project uses public data from CAL FIRE, the National Interagency Fire Center, the U.S. Census Bureau, OpenStreetMap and the National Weather Service.

Prathyek Poojary, Gautam Anand, Devesh Aggarwal and Suhurrith Adhikari built California Wildfire Recovery with [Sim](https://www.sim.ai) and Claude for the Anthropic x Sim hackathon.
