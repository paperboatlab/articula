#pragma once

// What a guest of a shared hub may be told its host has: what is Paperboat's (it ships with Paperboat or is in
// Paperboat's own index) and what is the hub's own. Anything else is the host's and isn't named, unless a file of the
// hub asks for it. Paperboat says where each thing is from (`paperboat list --json`); one without that list, before
// 0.16, tells nothing apart, and nothing is taken for Paperboat's. The share decides its own answers by the same rule
// (paperboat's apps/share/src/guest.ts).

#include <map>
#include <set>
#include <string>

#include "ops.hpp"

namespace articula {

class GuestList {
 public:
  // `rows`: what `paperboat list --json` printed, anything else for none.
  GuestList(const json& rows, const fs::path& hub);
  static GuestList ask(const fs::path& hub);

  bool told() const { return told_; }  // there was a list
  // An example by its id, a package or a Modelica library by its name, a runtime ("julia", or a version of it,
  // "julia@1.11.9"). Installed or not: what Paperboat's index has says nothing of the host.
  bool example(const std::string& id) const { return examples_.contains(id); }
  bool package(const std::string& name) const { return packages_.contains(name); }
  bool library(const std::string& name) const { return libraries_.contains(name); }
  bool runtime(const std::string& id) const { return runtimes_.contains(id.substr(0, id.find('@'))); }
  // The packages, whoever's, that bring a library.
  std::set<std::string> packages_of(const std::string& library) const;

 private:
  bool told_ = false;
  std::set<std::string> examples_, packages_, libraries_, runtimes_;
  std::multimap<std::string, std::string> brought_by_;  // library → package
};

// The packages hub.toml asks for: the names in its [packages].
std::set<std::string> packages_asked_for(const fs::path& hub);

// The libraries the hub's models and packages say they use (the `uses` annotation).
std::set<std::string> libraries_used(const fs::path& hub);

}  // namespace articula
