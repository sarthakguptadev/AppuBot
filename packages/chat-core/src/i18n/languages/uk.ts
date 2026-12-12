// Ukrainian: every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/uk';
import shared from '../areas/shared/uk';
import prefs from '../areas/prefs/uk';
import cloud from '../areas/cloud/uk';
import chat from '../areas/chat/uk';
import shell from '../areas/shell/uk';
import main from '../areas/main/uk';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
