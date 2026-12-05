// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/tr';
import shared from '../areas/shared/tr';
import prefs from '../areas/prefs/tr';
import cloud from '../areas/cloud/tr';
import chat from '../areas/chat/tr';
import shell from '../areas/shell/tr';
import main from '../areas/main/tr';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
