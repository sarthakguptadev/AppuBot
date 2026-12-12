// Chinese (Simplified): every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/zh-CN';
import shared from '../areas/shared/zh-CN';
import prefs from '../areas/prefs/zh-CN';
import cloud from '../areas/cloud/zh-CN';
import chat from '../areas/chat/zh-CN';
import shell from '../areas/shell/zh-CN';
import main from '../areas/main/zh-CN';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
