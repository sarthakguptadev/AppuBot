// Russian: every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/ru';
import shared from '../areas/shared/ru';
import prefs from '../areas/prefs/ru';
import cloud from '../areas/cloud/ru';
import chat from '../areas/chat/ru';
import shell from '../areas/shell/ru';
import main from '../areas/main/ru';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
