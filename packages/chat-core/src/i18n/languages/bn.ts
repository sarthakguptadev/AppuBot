// Bengali: every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/bn';
import shared from '../areas/shared/bn';
import prefs from '../areas/prefs/bn';
import cloud from '../areas/cloud/bn';
import chat from '../areas/chat/bn';
import shell from '../areas/shell/bn';
import main from '../areas/main/bn';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
