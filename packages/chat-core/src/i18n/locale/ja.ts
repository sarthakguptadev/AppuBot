// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/ja';
import shared from '../areas/shared/ja';
import prefs from '../areas/prefs/ja';
import cloud from '../areas/cloud/ja';
import chat from '../areas/chat/ja';
import shell from '../areas/shell/ja';
import main from '../areas/main/ja';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
