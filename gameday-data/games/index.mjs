// Registry of playable GameDays. esbuild bundles these JSON files into the
// Edge Function, so gameday-data/ never has to be published.
import g07 from "./07.json" with { type: "json" };

export default { "07": g07 };
