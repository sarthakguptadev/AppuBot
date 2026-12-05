// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/th';
import shared from '../areas/shared/th';
import prefs from '../areas/prefs/th';
import cloud from '../areas/cloud/th';
import chat from '../areas/chat/th';
import shell from '../areas/shell/th';
import main from '../areas/main/th';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
