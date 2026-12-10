// German: every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/de';
import shared from '../areas/shared/de';
import prefs from '../areas/prefs/de';
import cloud from '../areas/cloud/de';
import chat from '../areas/chat/de';
import shell from '../areas/shell/de';
import main from '../areas/main/de';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
