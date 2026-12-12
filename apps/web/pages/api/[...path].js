import { handler } from "../../../server/api.mjs";

export const config = { api: { bodyParser: false }, maxDuration: 300 };
export default handler;
