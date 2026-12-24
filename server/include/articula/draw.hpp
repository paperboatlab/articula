#pragma once

#include <string>
#include <string_view>
#include <vector>

namespace articula {

// A change made on the diagram, written into a .mo file's own text: `text`, the whole file, with the page's editing
// calls `calls` (add, update and delete a component, add and delete a connection, set a modifier, a binding or a
// parameter) made to its class `model`. Only the declarations, connect statements and annotations a call names change;
// every other byte stays, and a comment inside what changes is kept. The class is never written anew as omc would
// list it, and omc never reads the text for this.
//
// Throws articula.msg.does-not-parse (the file can't be read through), articula.msg.draw-gone (what a call names
// isn't there) and articula.msg.draw-refused (it can't be done in place).
std::string drawn(std::string_view text, std::string_view model, const std::vector<std::string>& calls);

// The same rule for omc's own copy of the class: the annotation of a component, `(Placement(…), Dialog(…))` as omc's
// getElementAnnotation gives it, with the place the page's updateComponent `call` gives (#533). omc's own updateComponent
// drops what the call doesn't say: the part's place on the icon, a `visible`, a Dialog.
std::string placed(std::string_view annotation, std::string_view call);

}  // namespace articula
