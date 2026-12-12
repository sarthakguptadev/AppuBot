// Italian: every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/it';
import shared from '../areas/shared/it';
import prefs from '../areas/prefs/it';
import cloud from '../areas/cloud/it';
import chat from '../areas/chat/it';
import shell from '../areas/shell/it';
import main from '../areas/main/it';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
