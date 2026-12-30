const fs = require('fs');
const path = require('path');

/** More windows than anybody works with. A file with a larger list is wrong. */
const MAX_WINDOWS = 20;
/** How much of a window must be on a screen, so that the user can take it with the mouse */
const MIN_VISIBLE = 100;

function isPlace(place) {
  return !!place && ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(place[key])) && place.width > 0 && place.height > 0;
}

function isOnScreen({ x, y, width }, areas) {
  return areas.some((area) =>
    Math.min(x + width, area.x + area.width) - Math.max(x, area.x) >= MIN_VISIBLE &&
    y >= area.y - 1 && y <= area.y + area.height - MIN_VISIBLE
  );
}

/**
 * Remembers where the windows were, so that the next start opens the same ones. The page in each window restores its session by itself.
 */
class WindowList {
  constructor(filePath) {
    this.filePath = filePath;
    this.markPath = `${filePath}.restore`;
  }

  /** The next start opens the windows again, whatever the preference says. The user restarts for an update, not to begin with nothing. */
  restoreAtNextStart() {
    try {
      fs.writeFileSync(this.markPath, '');
    } catch (e) {
      console.warn('Could not mark the windows for the next start:', e.message);
    }
  }

  /** Whether this start follows restoreAtNextStart. It is true only once. */
  takeRestoreMark() {
    try {
      fs.unlinkSync(this.markPath);
      return true;
    } catch (e) {
      return false;
    }
  }

  /** Returns the places of the windows. One that is on no screen any more has only its size. `areas`: of the screens */
  load(areas) {
    let places;
    try {
      places = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    } catch (e) {
      return []; // The first start, or a file that somebody changed
    }
    if (!Array.isArray(places)) {
      return [];
    }
    return places.filter(isPlace).slice(0, MAX_WINDOWS).map(({ x, y, width, height, isMaximized, isFullScreen, sessionId }) => ({
      width,
      height,
      ...(isOnScreen({ x, y, width }, areas) ? { x, y } : {}),
      isMaximized: isMaximized === true,
      isFullScreen: isFullScreen === true,
      ...(typeof sessionId === 'string' ? { sessionId } : {}),
    }));
  }

  save(places) {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      // A crash in the middle must not leave half a file.
      const tempPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tempPath, JSON.stringify(places));
      fs.renameSync(tempPath, this.filePath);
    } catch (e) {
      console.warn('Could not save the places of the windows:', e.message);
    }
  }
}

/** Whether the last session comes back without a question. The page has the same preference and the same default. */
function shouldRestoreWindows(preferencesPath) {
  try {
    return (JSON.parse(fs.readFileSync(preferencesPath, 'utf8')).lastSession ?? 'always') === 'always';
  } catch (e) {
    return true;
  }
}

module.exports = { WindowList, shouldRestoreWindows };
