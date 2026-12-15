# Ticket bot in Microsoft Teams: local testing

The backend answers Teams at `POST /api/teams/messages`. With `TEAMS_APP_ID` empty in
`backend/.env` (the default), it runs in **local test mode**: it only accepts messages from this
computer and only replies to the simulator on this computer.

## Run the simulator

1. Install it once: `npm install -g @microsoft/m365agentsplayground`
2. Start the backend as usual (port 8000).
3. In this `teams` folder, run:
   `agentsplayground -e "http://localhost:8000/api/teams/messages" -c "msteams"`
   A Teams-like chat opens in the browser (http://localhost:56150).

## Link the simulator's user to a user of the app

The simulator pretends to be the person in `.m365agentsplayground.yml` (made-up IDs).
1. Super admin > company card > **Connect Teams**: paste the `tenantId` from that file.
2. Manager > Users > edit a user > **Teams account**: `teams.test@example.com`
   (the `userPrincipleName` in that file).
3. Say "hi" in the simulator. Employees get the ticket assistant; agents and managers the
   department assistant. Type **new** to start a fresh conversation.

Restart the simulator after changing the yml file.
