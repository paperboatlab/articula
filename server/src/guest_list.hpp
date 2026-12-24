#pragma once

// What a guest of a shared hub may be told its host has. Paperboat decides it (`paperboat list --guest <hub folder>`):
// what ships with Paperboat or is in Paperboat's own index, and what the hub's own packages bring. One that doesn't know
// the option, before 0.16, tells nothing apart, and nothing is taken for Paperboat's. What a file of the hub asks for is
// told as well, whoever's it is.

#include <set>
#include <string>

#include "ops.hpp"

namespace articula {

class GuestList {
 public:
  // `rows`: what the command printed, anything else for none.
  explicit GuestList(const json& rows);
  static GuestList ask(const fs::path& hub);

  bool told() const { return told_; }  // there was a list
  // An example by its id, a package or a Modelica library by its name, a runtime ("julia", or a version of it,
  // "julia@1.11.9"). Installed or not: what Paperboat's index has says nothing of the host.
  bool example(const std::string& id) const { return examples_.contains(id); }
  bool package(const std::string& name) const { return packages_.contains(name); }
  bool library(const std::string& name) const { return libraries_.contains(name); }
  bool runtime(const std::string& id) const { return runtimes_.contains(id.substr(0, id.find('@'))); }

 private:
  bool told_ = false;
  std::set<std::string> examples_, packages_, libraries_, runtimes_;
};

// The packages hub.toml asks for: the names in its [packages].
std::set<std::string> packages_asked_for(const fs::path& hub);

// The libraries the hub's models and packages say they use (the `uses` annotation).
std::set<std::string> libraries_used(const fs::path& hub);

}  // namespace articula
