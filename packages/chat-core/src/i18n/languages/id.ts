// Indonesian: every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/id';
import shared from '../areas/shared/id';
import prefs from '../areas/prefs/id';
import cloud from '../areas/cloud/id';
import chat from '../areas/chat/id';
import shell from '../areas/shell/id';
import main from '../areas/main/id';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
