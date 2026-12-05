// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/ru';
import shared from '../areas/shared/ru';
import prefs from '../areas/prefs/ru';
import cloud from '../areas/cloud/ru';
import chat from '../areas/chat/ru';
import shell from '../areas/shell/ru';
import main from '../areas/main/ru';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
