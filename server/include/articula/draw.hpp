#pragma once

#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace articula {

// A change made on the diagram, written into a .mo file's own text: `text`, the whole file, with the page's editing
// calls `calls` (add, update, rename and delete a component, add and delete a connection, set a modifier, a binding or
// a parameter, keep a simulation setup) made to its class `model`. Only the declarations, connect statements and
// annotations a call names change;
// every other byte stays, and a comment inside what changes is kept. The class is never written anew as omc would
// list it, and omc never reads the text for this.
//
// A component goes with the connections at it, a connection with an `if` or a loop that has nothing else in it (#565).
//
// `free`: signals of a bus, `bus.speed`, that the calls name anew: refused as taken where a connection has one already.
//
// Throws articula.msg.does-not-parse (the file can't be read through), articula.msg.draw-gone (what a call names
// isn't there) and articula.msg.draw-refused (it can't be done in place).
std::string drawn(std::string_view text, std::string_view model, const std::vector<std::string>& calls,
                  const std::vector<std::string>& free = {});

// The class's own annotation, by a path of names in it, {"Icon", "graphics"}: `text` with the argument there written as
// `with`, made with all around it where it isn't there; `text` without it, nor what is left empty around it; and the
// bytes of the value it has, `{…}`, none where it has none.
std::string noted(std::string_view text, std::string_view model, const std::vector<std::string>& path,
                  const std::string& with);
std::string unnoted(std::string_view text, std::string_view model, const std::vector<std::string>& path);
std::optional<std::pair<std::size_t, std::size_t>> noted_at(std::string_view text, std::string_view model,
                                                            const std::vector<std::string>& path);

// The same rule for omc's own copy of the class: the annotation of a component, `(Placement(…), Dialog(…))` as omc's
// getElementAnnotation gives it, with the place the page's updateComponent `call` gives (#533). omc's own updateComponent
// drops what the call doesn't say: the part's place on the icon, a `visible`, a Dialog.
std::string placed(std::string_view annotation, std::string_view call);

// The annotation after the `constrainedby` of `part` in the class `model` of `text`, `(Placement(…))`, where that one
// gives the part its place (#539): omc counts it the constraint's, and says the part has none. "" for any other part.
std::string place_after(std::string_view text, std::string_view model, std::string_view part);

// Whether the class `model` of `text` says `public` again. omc puts such a class's public elements together as it
// changes the annotation of one (#545).
bool goes_public(std::string_view text, std::string_view model);

// Whether the page's deleteComponent or deleteConnection `call` has to be made in the text: omc's own takes nothing out
// of a statement that declares several, `Gain c, d;` (#564), or out of an `if` (#565), and leaves the connections of a
// component it takes. It answers as if it had done all of it.
bool goes_in_text(std::string_view text, std::string_view model, std::string_view call);

// An undo of a Delete (#538): `now`, omc's listing of the class `name`, with the components `parts` and the
// connections `wires` of `was`, its listing before they went. Each is the statement it was: dimensions, condition,
// prefixes, description, annotation, comments. It goes after the one it stood after, or the nearest before it that is
// still there; one of several names in a statement goes back among the others (#564).
//
// Throws articula.msg.draw-gone (`was` has no such statement, or a connection's end is gone) and
// articula.msg.draw-refused (another component has the name by now, or a connection was in an `if` that stayed).
std::string put_back(std::string_view now, std::string_view was, std::string_view name,
                     const std::vector<std::string>& parts,
                     const std::vector<std::pair<std::string, std::string>>& wires);

// What was changed of `from` to make it `to`, made in `text`, which somebody else has made of `from` meanwhile. Throws
// articula.msg.draw-refused where both changed the same place.
std::string carried(std::string_view text, std::string_view from, std::string_view to);

// Whether two texts say the same, but for where their comments stand: omc's listing puts the comment that ends a
// declaration's line on a line of its own, where an edit of that listing leaves it behind (#625).
bool same_but_comments(std::string_view one, std::string_view other);

// A component as its class declares it: what its `if` says, and its annotation, `(Placement(…),Dialog(…))` without blanks
// and comments, with what stands after a `constrainedby` behind its own; "" where it has none.
struct Declared {
  std::string name, condition, annotation;
};

// The components the class `model` of `text` declares. They are found by name: omc's own lists don't follow its
// getComponents where a statement declares several, `Gain c, d;` (#575). Its getComponentAnnotations gives those back to
// front in one of its two implementations, and its getNthComponentCondition counts statements.
std::vector<Declared> declared(std::string_view text, std::string_view model);

// The class `model` of the file `text` as omc loads it by itself: each of its words on the line it has in the file,
// with the `within` that puts it back in its package.
std::string alone(std::string_view text, std::string_view model);

}  // namespace articula
