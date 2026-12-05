// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/id';
import shared from '../areas/shared/id';
import prefs from '../areas/prefs/id';
import cloud from '../areas/cloud/id';
import chat from '../areas/chat/id';
import shell from '../areas/shell/id';
import main from '../areas/main/id';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
