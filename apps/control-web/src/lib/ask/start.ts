import { startLooking } from "../console/looking";
import { readSettings, SettingRefused, theRun } from "./settings";

// Next.js would log an error of the start hook and go on, so the process ends here: 64 for a setting, 1 for what nobody foresaw.
function end(code: number, words: Readonly<Record<string, string>>): void {
  console.log(JSON.stringify({ time: new Date().toISOString(), level: "ERROR", ...words, code }));
  process.exit(code);
}

export function readAtStart(): void {
  const folder = process.env.PLANEON_SETTINGS_DIR;
  const run = theRun();
  if (!run && !folder) return;
  try {
    // Next.js's own start file speaks plain http on every address.
    if (!run) throw new SettingRefused("START_FILE_REFUSED");
    const settings = readSettings(folder);
    run.tell(settings);
    startLooking(settings.page.programs);
  } catch (error) {
    if (error instanceof SettingRefused) end(64, { msg: "SETTING_REFUSED", reason: error.reason, setting: error.setting });
    else end(1, { msg: "NOT_FORESEEN" });
  }
}
