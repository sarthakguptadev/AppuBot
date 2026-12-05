// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/pl';
import shared from '../areas/shared/pl';
import prefs from '../areas/prefs/pl';
import cloud from '../areas/cloud/pl';
import chat from '../areas/chat/pl';
import shell from '../areas/shell/pl';
import main from '../areas/main/pl';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
