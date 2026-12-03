#!/usr/bin/env perl
# Adds timing to a Cua driver source tree for the driver bench (never shipped): every sleep, and the calls named
# below, record how long they took; each top-level tool call writes one line to the file CUA_DRIVER_PROFILE names.
#   perl apply.pl <libs/cua-driver/rust>
use strict;
use warnings;
use File::Basename qw(dirname);
use File::Find;

my $rust = shift or die "usage: apply.pl <libs/cua-driver/rust>\n";
my $here = dirname(__FILE__);
my $core = "$rust/crates/cua-driver-core/src";

sub slurp { local $/; open my $f, '<', $_[0] or die "$_[0]: $!"; my $s = <$f>; close $f; $s =~ s/\r\n/\n/g; $s }
sub spit { open my $f, '>', $_[0] or die "$_[0]: $!"; print $f $_[1]; close $f }

# the profile module and its macros
my $module = slurp("$here/profile.rs") . <<'EOF';

#[macro_export]
macro_rules! psleep {
    ($d:expr $(,)?) => {
        $crate::profile::sleep($d, concat!("sleep ", file!(), ":", line!()))
    };
}

#[macro_export]
macro_rules! ptsleep {
    ($d:expr $(,)?) => {
        $crate::profile::tsleep($d, concat!("sleep ", file!(), ":", line!()))
    };
}

#[macro_export]
macro_rules! ptime {
    ($name:expr, $e:expr) => {{
        let _prof_span = $crate::profile::Span::new(concat!($name, " ", file!(), ":", line!()));
        $e
    }};
}
EOF
spit("$core/profile.rs", $module);
my $lib = slurp("$core/lib.rs");
$lib =~ s/^(pub mod mcp_skills;)/pub mod profile;\n$1/m or die "lib.rs: no anchor\n";
spit("$core/lib.rs", $lib);

# one top-level line per tool call, and the platform tool's own time inside the dispatch
my $tool = slurp("$core/tool.rs");
$tool =~ s/\n    async fn invoke_authorized\(\n/\n    async fn invoke_authorized(\n        &self,\n        name: &str,\n        args: Value,\n        context: &crate::session_authorization::EffectiveAuthorizationContext,\n        evidence: &TrustedInvocationEvidence,\n    ) -> ToolResult {\n        let outer = crate::profile::begin();\n        let started = std::time::Instant::now();\n        let result = self.invoke_authorized_inner(name, args, context, evidence).await;\n        crate::profile::end(outer, name, started.elapsed());\n        result\n    }\n\n    async fn invoke_authorized_inner(\n/ or die "tool.rs: no invoke_authorized\n";
$tool =~ s/let mut result = (crate::recording::scope_dispatch_click_capture\s*(\((?:[^()]++|(?-1))*\))\s*\.await);/let mut result = crate::ptime!("platform tool", $1);/s or die "tool.rs: no dispatch\n";
spit("$core/tool.rs", $tool);

# calls worth a line of their own: [file pattern, call pattern, name]
my @timed = (
  ['platform-linux', 'crate::atspi::walk_tree_bounded_within', 'atspi walk'],
  ['platform-linux', 'crate::wayland::list_windows_dispatch', 'list windows'],
  ['platform-linux', 'crate::capture::screenshot_root_region_png', 'capture'],
  ['platform-linux', 'crate::wayland::screenshot_dispatch_with_pid', 'capture'],
  ['platform-linux', 'crate::capture_action_frame::publish_window', 'publish capture'],
  ['platform-linux/src/atspi', 'resolve_app_for_pid', 'atspi app lookup'],
  ['platform-linux/src/atspi', 'resolve_window_frame', 'atspi window frame'],
  ['platform-linux/src/atspi', 'collect_visited_bounded', 'atspi collect'],
  ['platform-linux/src/atspi', 'labelled_by_name', 'atspi labelled-by'],
  ['platform-linux/src/atspi', 'render', 'atspi render'],
  ['platform-windows', 'crate::win32::lookup_window_for_pid', 'window lookup'],
  ['platform-windows', 'crate::win32::list_processes', 'process list'],
  ['platform-windows', 'crate::uia::walk_tree_budgeted', 'uia walk'],
  ['platform-windows', 'crate::capture::screenshot_window_bytes', 'capture'],
  ['platform-windows/src/uia', 'CoCreateInstance', 'uia CoCreateInstance'],
  ['platform-windows/src/uia', '.ElementFromHandle', 'uia ElementFromHandle'],
  ['platform-windows/src/uia', '.BuildUpdatedCache', 'uia BuildUpdatedCache'],
  ['platform-windows/src/uia', 'node_cache_request', 'uia cache request'],
  ['platform-windows/src/uia', 'walk_root_by_pid', 'uia root walk'],
  ['platform-windows/src/tools', 'build_element_entry', 'element rows'],
  ['platform-macos', 'crate::windows::resolve_window_owner', 'window owner'],
  ['platform-macos', 'crate::ax::tree::walk_tree_budgeted', 'ax walk'],
  ['platform-macos', 'crate::capture::screenshot_window_bytes', 'capture'],
  ['platform-macos', 'crate::ax::exact_target::gather_background_facts', 'background facts'],
  ['platform-macos', 'crate::windows::window_info_by_id', 'window info'],
  ['platform-macos', 'crate::windows::window_on_current_space_by_id', 'window space'],
  ['platform-macos', 'crate::windows::window_bounds_by_id', 'window bounds'],
  ['platform-macos/src/ax', 'super::enablement::ensure_chromium_ax_enabled', 'ax enable'],
  ['platform-macos/src/ax', 'copy_top_level', 'ax top level'],
  ['platform-', 'crate::capture::resize_png_if_needed', 'png resize'],
  ['platform-', 'B64.encode', 'base64'],
  ['cua-driver-core', 'publish_for_session', 'snapshot publish'],
  ['platform-', 'cua_driver_core::window_state_view::apply', 'view shaping'],
);

my $bal = qr/(\((?:[^()]++|(?-1))*\))/;
my %count;
find({ no_chdir => 1, wanted => sub {
  my $file = $File::Find::name;
  return unless $file =~ /\.rs$/ && $file =~ m{/crates/(cua-driver-core|platform-linux|platform-windows|platform-macos)/src/};
  my $mac = $1 eq 'cua-driver-core' ? 'crate' : 'cua_driver_core';
  return if $file =~ m{/profile\.rs$};
  our $src = slurp($file);
  my $orig = $src;
  # leave comments and strings alone: a match on a line that is a comment up to it, or inside a string, stays as it is
  my $code = sub {
    my ($pos) = @_;
    my $start = rindex($src, "\n", $pos) + 1;
    my $before = substr($src, $start, $pos - $start);
    (my $quotes = $before) =~ s/\\.//g;
    $before !~ m{//} && ($quotes =~ tr/"//) % 2 == 0;
  };
  $src =~ s{tokio::time::sleep\s*$bal}{ $code->($-[0]) ? $mac . '::ptsleep!' . $1 : $& }ge;
  $src =~ s{std::thread::sleep\s*$bal}{ $code->($-[0]) ? $mac . '::psleep!' . $1 : $& }ge;
  # a bare sleep() is std's where the file or its parent module imports it
  if ($src =~ /^use std::thread::sleep;$/m || $src =~ /^use super::\*;$/m) {
    $src =~ s{(?<![\w:.!])sleep\s*$bal}{ $code->($-[0]) ? $mac . '::psleep!' . $1 : $& }ge;
  }
  for my $t (@timed) {
    my ($where, $call, $name) = @$t;
    next unless index($file, $where) >= 0;
    if ($call =~ /^\.(\w+)$/) {
      my $m = $1;
      $src =~ s{(?<![\w.])(\w+(?:\.\w+)*)\.$m\s*$bal(\s*\.await)?}{ $code->($-[0]) ? $mac . '::ptime!("' . $name . '", ' . $1 . '.' . $m . $2 . ($3 // '') . ')' : $& }ge;
    } else {
      my $q = quotemeta $call;
      $src =~ s{(?<![\w:.])(?<!fn )$q\s*$bal(\s*\.await)?}{ $code->($-[0]) ? $mac . '::ptime!("' . $name . '", ' . $call . $1 . ($2 // '') . ')' : $& }ge;
    }
  }
  if ($file =~ m{platform-linux/src/atspi/native\.rs$}) {
    $src =~ s/(async fn call<T>\(fut: impl std::future::Future<Output = T>\) -> Option<T> \{\n)/$1    let _prof_span = cua_driver_core::profile::Span::new("atspi call");\n/ or die "native.rs: no call()\n";
  }
  if ($src ne $orig) { spit($file, $src); $count{$file} = 1; }
}}, "$rust/crates");
print scalar(keys %count), " files timed\n";
