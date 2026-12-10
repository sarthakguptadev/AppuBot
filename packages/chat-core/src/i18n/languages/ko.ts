// Korean: every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/ko';
import shared from '../areas/shared/ko';
import prefs from '../areas/prefs/ko';
import cloud from '../areas/cloud/ko';
import chat from '../areas/chat/ko';
import shell from '../areas/shell/ko';
import main from '../areas/main/ko';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
