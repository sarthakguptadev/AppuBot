// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/zh-CN';
import shared from '../areas/shared/zh-CN';
import prefs from '../areas/prefs/zh-CN';
import cloud from '../areas/cloud/zh-CN';
import chat from '../areas/chat/zh-CN';
import shell from '../areas/shell/zh-CN';
import main from '../areas/main/zh-CN';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
