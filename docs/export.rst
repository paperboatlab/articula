Export and import
=================

**Model ▸ Export…** (:kbd:`Ctrl E`) opens the export and import dialog on the kind used last; **Model ▸
Export as** and **Model ▸ Import** open it on one kind. The kinds are down the left, grouped; the right
holds the chosen kind's options, **Where** it goes, and **In a terminal**: the same export as an ``articula export`` command, with Copy. A kind that
can't be chosen now stays in the list, greyed, and says why.

Export
------

**Where** takes a path relative to the workspace (the folder or hub open in Articula); the defaults below
are such paths. In a **hub** an export stays inside it (**Change…** opens the hub's picker), so the hub
keeps it and its history. In a **folder** it may go anywhere on this computer: an absolute path or
``~/…``, or **Change…**, the system's save dialog in a Paperboat window. A file already there is replaced
only when you say so: Articula asks (**Replace** or **Cancel**) before it writes anything, unless you just
chose that file with **Change…**, whose picker asked already. In a hub, its earlier version stays in the
hub's history.

.. list-table::
   :header-rows: 1
   :widths: 18 18 64

   * - Kind
     - Goes to
     - What it is
   * - Station
     - ``stations/<model>.pst``
     - The model as it is, for Simplicial (see below), on the equations path, events included. **Path**
       is Auto (the default) or Equations, the same path. A model with something the equations path can't take yet (an
       external function with no C source, and the others below) isn't a station yet: the export says
       why. There is no FMU path (`No FMU path`_).
   * - Linear station
     - ``stations/<model>-linear.pst``
     - The model linearised at an **operating point** (parameters changed for the linearisation only,
       ``alpha0 = 0``; the inputs at 0; a time, 0 for the start), as a station with one block:
       ẋ = A x + B u, y = C x + D u. Its inputs and outputs are the model's, each counted from its value at
       the operating point, and x starts at 0. It is built on the equations path, so it needs no omc to
       run.
   * - Linear model
     - ``<model folder>/out/<model>-lin.jl``
     - A, B, C, D at the operating point, written by omc's ``linearize`` as Julia (a function returning the
       matrices and the names of the states, inputs and outputs), Python, MATLAB or Modelica. Julix
       ``include``\ s the Julia one and designs a controller from it.
   * - FMU
     - ``<model folder>/out/<model>.fmu``
     - FMI 2.0 or 3.0, co-simulation (with CVODE or Euler inside) or model exchange, built by omc's
       ``buildModelFMU`` for this computer, for another FMI tool. In Julia, FMI.jl loads it. It isn't a
       station: a station runs as WebAssembly, and an FMU is native code.
   * - Flat model
     - ``<model folder>/out/<model>.flat.mo``
     - omc's ``instantiateModel``: every equation in one class.
   * - Equations
     - ``<model folder>/out/<model>.dae.xml``
     - omc's ``dumpXMLDAE`` at a **stage**: flat, optimised, or the back end (after index reduction and
       tearing, with how each equation is solved).
   * - Results
     - ``runs/<date>_<model>/run.csv``
     - The last simulation as CSV: time, then each variable it returned.

From a terminal
~~~~~~~~~~~~~~~

The dialog's command runs the same export without the app, into the current folder::

   articula export model/Furuta.mo --model Furuta.Pendulum --as linear --set alpha0=0 --lang julia --out design/out/pendulum-lin.jl

``--as`` is ``station``, ``linear-station``, ``linear``, ``fmu``, ``flat`` or ``equations``; ``--set
a=1,b=2`` and ``--at <s>`` the operating point; ``--lang``, ``--fmi``, ``--type cs|me``, ``--solver
cvode|euler`` (the FMU's), ``--stage flat|optimiser|backEnd`` and ``--path auto|ode`` (the same, the
equations path; ``--path fmu`` is refused) the options above. Without ``--out`` it writes ``<model>`` with
the kind's extension. A file already there stops it, unless ``--replace``. ``articula help`` lists them.

``articula export --from-pst <old.pst> [--out <new.pst>] [--replace]`` exports a station packed before (an
FMU-path one too) again, from the Modelica inside it (`An FMU-path .pst from Articula 0.1`_).

Equations solved together
~~~~~~~~~~~~~~~~~~~~~~~~~

Most of a model's equations each give one unknown from what is known. Some must be solved together: a
motor's rotor geared rigidly to a mass gives four (the mass's and the rotor's accelerations and the two
forces in the gear) that each need the others. omc groups these as a *torn set*.

On the equations path a torn set that is **linear** in its unknowns is solved at each evaluation of the
equations: the station assembles it as A·z = b, its coefficients computed from the state, the inputs and
the props, and solves it by Gaussian elimination with partial pivoting, in a fixed order, in its own code.
The station's ``domain/<model>.cpp`` shows each set and the equations it comes from. A set is linear when
each unknown appears only added, subtracted, multiplied by an expression free of the set's unknowns or
divided by one.

A **nonlinear** set (an unknown under a function, a power, an ``if`` or in a product of two) is solved at
each evaluation by damped Newton's method. It starts from each unknown's ``start`` value (0 when it has
none), every time, so f is a function of the time, the state, the inputs and the props alone: the same
values give the same result, bit for bit, whatever called it before. The Jacobian is derived from the
equations by the generator. A step halves while it doesn't lower the largest residual, at most 10 times.
The solve has converged when a full Newton step would move no unknown by more than 1e-12 of its size (or
1e-12 near zero), or by no more than 1e-8 once that step no longer lowers the largest residual (the
rounding floor of an ill-conditioned set); a residual that isn't a number is never taken as lower. It
gives up after 50 iterations. Then the run stops, and its log says ``the nonlinear torn set of equations …
did not converge at t = … in 50 iterations (|r| = …)``. A model whose start values are far from the
solution can fail where a better ``start`` would not, as in OpenModelica. A set calling a function the
generator can't differentiate is refused, with its reason.

A set can be singular at some states (a mechanism at a dead point). There the run stops, and its log
says ``the torn set of equations … is singular at t = …``: a pivot was zero, not a number, or at most
1e-12 of its equation's largest coefficient (so an equation written in small units is not taken for a
singular one).

The initial state
~~~~~~~~~~~~~~~~~

A state with ``fixed = true`` starts at its ``start`` value, which is a prop of the station
(``<state>_start``). The others start where the model's ``initial equation`` section puts them: the
station solves the initial equations for them when it starts, by the same damped Newton, from their
``start`` values, at t = 0 with the inputs at 0 (no input has arrived yet). A variable other than a
state with ``fixed = true`` (a mass's position, when omc picked a spring's stretch for the state) is
held at its ``start`` value there too, as in OpenModelica. ``homotopy(actual, simplified)`` takes the
actual expression. The Jacobian is by forward differences, column by column in a fixed order, so the
same props give the same initial state, bit for bit. If it doesn't converge, the run stops at its
start and its log says ``the initial problem for … did not converge at t = 0 …``. An ``assert`` or
``terminate`` in an ``initial equation`` section is a check, not an equation: it isn't counted.

**The inputs at the start differ from OpenModelica's.** Simplicial makes the station from its props
before any input arrives, so the initial equations see every input at 0. OpenModelica solves them with the inputs' values at the start time. With ``initial equation der(x) = 0`` and
``der(x) = u - x``, a station whose input u is 1 at t = 0 starts at x = 0, where OpenModelica starts at
x = 1. A model whose initial state depends on an input that isn't 0 at the start needs a start value
that says so until the station can be given its inputs before it starts.

The initial equations must be as many as the states not fixed. Where they are fewer or more, or the
model has an ``initial algorithm``, it isn't a station yet, and the export says why. A model with no initial equations at all starts each
state not fixed at its ``start`` value, as OpenModelica does (with a warning), and the export's notes
name each one.

Events
~~~~~~

On the equations path a relation outside ``noEvent`` and ``smooth`` (``x < lo``, ``time >= 2``) holds
its value between events, as in OpenModelica, so the equations stay smooth inside a solver step. A sign
change of its ``a - b`` is an event:
Simplicial locates it inside the step and ends the step there. At an event the station runs Modelica's
event iteration. It takes the discrete variables and the relations from the equations, with ``pre(v)``
reading the round before, until none changes. The relation that crossed takes the side it crossed to,
and one exactly at zero keeps its value. After 100 rounds the run stops, and its log says ``the event
iteration at t = … did not settle in 100 rounds``. ``edge(b)`` and ``change(v)`` read ``pre`` too.

Simplicial fires an event when a function goes from one side into or through zero, never when it
leaves an exact zero that no event put there. So the station reports a relation whose ``a - b`` is
exactly zero on the side its held value has. A relation at zero on a step's end (``time >= 1`` with
steps of 0.25 s) then turns at the start of the next step, at most 1e-12 s later. One that starts at
zero (``v > 0`` with ``v`` starting at 0) turns as ``v`` leaves zero.

The discrete variables and the held relations are the station's discrete state. A solver doesn't see
them, and the model's states don't include them (articula#183). **Path** ``Auto`` takes the equations
path for a model with events (articula#238). The station needs Simplicial v0.2.0 or later, which keeps
a model's discrete state; with an older one the build stops at a message saying so.

A ``when`` clause runs at the event where its condition becomes true. Its first branch (``when``, then each
``elsewhen``) whose condition rises runs. It assigns discrete variables from ``pre`` values, and its
``reinit(x, e)`` sets a state once the round ends, with ``pre(x)`` in ``e`` reading x before the event. A
discrete variable a ``when`` clause assigns holds its value between events. At the start, only a ``when
initial()`` clause runs; a condition that is already true then runs only when it becomes true again, as
in OpenModelica. ``assert`` in a ``when`` clause is a check and is skipped. omc's equation dump keeps only
the first branch of a clause, so Articula reads the clauses from the flattened model. A ``when`` on a
vector of conditions (``when {a, b}``) runs when any of them becomes true. A clause's equations hold
together: each reads the new value of a variable another of them assigns (a ``CombiTimeTable``'s
``nextTimeEvent`` from the ``nextTimeEventScaled`` just found), so they run in the order they read each
other, and equations that read each other in a loop are refused.

The equations path doesn't take these yet. Each refuses it with its reason:

- ``terminate``;
- a ``when`` clause inside an ``if``- or ``for``-equation, or an ``if`` or ``for`` inside a ``when`` clause;
- a ``when`` statement in an algorithm;
- ``sample`` and clocked partitions;
- ``delay`` and ``spatialDistribution``;
- ``initial()`` outside a ``when`` condition, and ``terminal()``;
- ``floor``, ``ceil``, ``integer``, ``div``, ``mod`` and ``rem`` outside ``noEvent``, whose jumps are
  events. In a ``when`` clause's body, which runs only at events, they are taken as they are.

A relation inside a nonlinear torn set is evaluated as it is, without an event, since the Newton
solve reads it at each iterate. OpenModelica makes an event of it, so the export's notes name the
relation.
``pre(v)`` there reads the discrete state, which holds through the solve.

External functions
~~~~~~~~~~~~~~~~~~

A function declared ``external "C"`` runs in the station as C, compiled from its sources into the
station (`articula#184 <https://github.com/paperboatlab/articula/issues/184>`_). The export finds its C
where Modelica says, wherever its library lies:

- its ``Include`` annotation, and each file it includes with a quoted ``#include "…"``, found beside the
  including file or in its ``IncludeDirectory`` (by default ``modelica://<Library>/Resources/Include``);
- each name in its ``Library`` annotation as a source file, ``<name>.c``, in its ``SourceDirectory``, else
  ``modelica://<Library>/Resources/Source``, else ``Resources/C-Sources`` (where the Modelica Standard
  Library keeps its own), with what it includes. ``m``, the C maths library, is the C library's own.
- the Modelica Standard Library's own libraries are several files each, as its
  ``Resources/C-Sources/readme.txt`` lists them: ``ModelicaStandardTables`` is
  ``ModelicaStandardTables.c`` and ``ModelicaStandardTablesUsertab.c``, ``ModelicaExternalC`` is
  ``ModelicaFFT.c``, ``ModelicaInternal.c``, ``ModelicaRandom.c`` and ``ModelicaStrings.c``
  (`articula#231 <https://github.com/paperboatlab/articula/issues/231>`_). Each is copied whole, and
  begins with the switches the MSL's C offers for a place with no file system, clock or process id
  (``NO_FILE_SYSTEM``, ``NO_TIME``, ``NO_PID``, and ``DUMMY_FUNCTION_USERTAB``: a table comes from the
  model, never from ``usertab()``), since a station's module has none of them. ``ModelicaIO``,
  ``ModelicaMatIO`` and ``zlib`` read and write files: a table reaches them only to read itself from a
  file, which those switches compile out, so they aren't copied. A function of their own is refused.

Each file is copied into the station's ``domain/externals/``, under ``<Library>/include/`` or
``<Library>/lib/``, its includes pointed at the copies. A ``.c`` file pulled in by an ``#include`` is
renamed ``.c.inc``, so only a library's sources are compiled on their own. Beside them,
``domain/externals/<station>_externals.c`` holds the model's ``Include`` texts and one wrapper per
function, which calls it as its external clause says, with the types Modelica's external interface
gives (MLS 12.9.1): a ``Real`` input passed as ``double``, an ``Integer``, ``Boolean`` or enumeration input
as ``int``, a ``String`` as ``const char*``, an array as a pointer to its elements in row-major order
(``const double*``, ``const int*``) with its sizes (``size(a, k)``, a ``size_t``), an external object as
``void*``, and an output passed by pointer when the clause names it. A library that includes ``ModelicaUtilities.h`` and
has none of its own gets Articula's. All of this is C, compiled as C, both into the station's program
and into its module, so it may use C that isn't C++. ``domain/externals/`` is rewritten on every export.

``ModelicaUtilities.h``'s functions are the station's: ``ModelicaMessage`` and ``ModelicaWarning`` write to
the station's log, and ``ModelicaError`` ends the run with its message, as a singular torn set does.

The equations path takes an external function whose inputs are ``Real``, ``Integer``, ``Boolean`` or
enumeration scalars or arrays, ``String`` values and external objects, with one ``Real``, ``Integer`` or
``Boolean`` output. An array argument is a parameter array omc has scalarised (``table[1,1]`` …), or an
array written out (``{a, b}``, ``[a, b; c, d]``). A ``String`` argument is a constant: a literal, or a
parameter bound to one. These it refuses, naming the function and the reason:

- a function whose library comes as a binary only: no ``<name>.c`` in any of the folders above (the
  message names the library and the folders);
- a function whose C includes a file lying outside its library's include and source folders (the
  message names the file): the station carries only what is copied into it, so nothing is read from
  this computer when it is built;
- a record argument, an array or ``String`` output, more than one output, or a ``String`` argument
  computed from other values;
- a language other than C (``external "FORTRAN 77"``);
- an external call passing an expression other than an input, an output or an array's size
  (``size(x, 1)``).

External objects
^^^^^^^^^^^^^^^^

An external object (``ExternalObject``, an MSL table's ``tableID``) is made once, when the station's
model is made from its props: its constructor runs with the parameters it is bound to, and the object
is held with them. Its destructor runs when the model goes. Each function the equations call with it
gets the object's pointer. An object's C may keep state between calls, as a ``CombiTimeTable`` keeps
the interval its last time event left it in.

The Modelica Standard Library's tables
^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^

``CombiTable1Ds`` and ``CombiTimeTable`` take the equations path when their table is given in the
model (``table = [0, 0; 1, 2]``, ``tableOnFile = false``,
`articula#231 <https://github.com/paperboatlab/articula/issues/231>`_), and so do the other tables built
the same way (``CombiTable1Dv``, ``CombiTable2Ds``). They run the MSL's own C, so a station
interpolates and extrapolates as OpenModelica does.

A ``CombiTimeTable`` makes its time events through a ``when`` on a vector of conditions, ``when {time >=
pre(nextTimeEvent), initial()}``. The relation ``time >= pre(nextTimeEvent)`` is held like any other, so
the run ends a step where time reaches the table's next point (to within 1e-12 s of it), and the event
iteration finds the next point. A jump in the table falls between two steps, as in OpenModelica,
wherever the run's clock lies.

A table read from a file (``tableOnFile = true``) is refused: a station's module has no file access, so
the message asks for the table in the model.

Outputs on the equations path
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

On the equations path the station is the model's ODE: its state x, the derivatives f(t, x, u) and the
outputs g(t, x, u), each a function of the time, the state and the inputs u. On the run's solver (the
default) Simplicial integrates x with the flow's other states and evaluates f at each of the solver's
stages. The block's outputs are g, evaluated by the run at each pass's own time and state, and at its own
inputs when an output reads one: an adaptive solver's trial points and rejected steps, a stage's order or
a discrete input changing at a hit (a Step at 0.5 s) don't change them. When the run steps the model
instead (under a Step flow), they are g at the end of each step.

The generated model class
~~~~~~~~~~~~~~~~~~~~~~~~~

The station's ``domain/<model>.cpp`` holds the model as a ``paperboat::Model``. Besides the derivatives,
it overrides:

.. list-table::
   :header-rows: 1
   :widths: 24 76

   * - Override
     - What it gives the run
   * - ``outputs(t, x, in)``
     - g at the time, the state and the inputs the run passes: the block's outputs.
   * - ``feedthrough()``
     - Whether an output reads an input, through the model's equations (an output equal to a state, or
       to a state times a parameter, does not; each unknown of a torn set reads all that the set reads); on a **Linear station**, whether D has a nonzero entry,
       from its props as they are. With feedthrough the run passes each pass's inputs to ``outputs()``
       and counts the block in an algebraic loop; without, it reads the outputs before the pass and
       passes no inputs, so a strictly proper plant (D = 0) closes a loop with a controller as an ODE.
   * - ``states()``
     - Each state's name and unit, in the order the state vector holds them (omc's order, which is not
       always the declaration's).
   * - ``linear()``
     - Only on a station exported as **Linear station**: its exact A, B, C and D, row by row over the
       states as ``states()`` names them and the block's inputs and outputs, so Simplicial need not
       linearise it again. They are read from its props (``A[1,1]`` …), so a changed entry changes
       ``linear()`` as it changes f and g.
   * - ``read()``
     - A readout of the state alone, g at t = 0 with no inputs (the end of a run, a log). Runs read
       ``outputs()``.
   * - ``events()``, ``on_event()``, ``discrete_states()``
     - Only on a station with events (`Events`_): its held relations' functions, the event iteration at
       an event, and the names of its discrete state. A value held in the discrete state is no input,
       so an output that reads one has no feedthrough through it.

The station module
~~~~~~~~~~~~~~~~~~

A station runs from its module, ``station.wasm``: in Julix through JulixBase.jl (its ``Station("x.pst")``, in the
Julia session) and, from Simplicial 0.3.0 with Paperboat 0.5.0, in Simplicial too (Paperboat's station host,
``paperboat-station``): the generated sources compiled to
WebAssembly in Paperboat's build image by ``paperboat module build <station dir>``, which puts it in the
station's ``build-wasm/`` folder with ``station.wasm.json`` beside it. **Export ▸ Station** and **Linear
station** build it, then pack it, and the ``.pst``'s ``PACKAGE.json`` gets a ``module`` entry:

.. list-table::
   :header-rows: 1
   :widths: 24 76

   * - Key
     - Meaning
   * - ``path``
     - The module in the archive: ``station.wasm``, at its top.
   * - ``sha256``
     - The module's SHA-256; unpacking refuses a module whose bytes differ.
   * - ``abi``
     - The station module interface it exports (``paperboat/system.h``): 2 with Paperboat 0.5.0, 1 with
       Paperboat 0.4.0.
   * - ``build_image``
     - What built it: the build image's name and version, such as ``paperboat-runtime-wasm-build:0.4.0-dev-r2``
       (Paperboat 0.5.0's).

Each export generates the station afresh and removes an older ``build-wasm/``, so a module built there from
the last export's sources is never packed with this one's. (``paperboat pack`` also packs a
``station.wasm`` put at the station's top by hand, as it is.) Without a module the ``.pst`` is as before: it
runs as a station, but JulixBase.jl can't run it in Julix.

Building the module
^^^^^^^^^^^^^^^^^^^

This applies from Articula 0.2.0, with Paperboat 0.4.0. Articula 0.1.1
packs the station without a module. Paperboat 0.3.1 has no build image yet, so its ``module build``
refuses (*this Paperboat has no build image (wasm-build), so it can't build a station's module yet*), and
the export fails with that reason (Articula 0.2.0 needs Paperboat 0.4.0). Articula 0.3.0 was tested on
Paperboat 0.5.0, whose build image exports station ABI 2, the interface Simplicial 0.3.0 runs a station through;
Simplicial 0.3.0's ``pack`` takes only ABI 2 modules and builds an older one again.

The export runs ``paperboat module build`` on the generated station before it packs it. The build runs in
Paperboat's build image (the ``wasm-build`` runtime: wasi-sdk, CMake, Ninja and Simplicial's WebAssembly
SDK, pulled on first use, then offline), so packing a station needs no compiler, CMake or Simplicial
sources on this computer: only podman or docker, which omc needs here already. The same sources give the
same ``station.wasm`` on every computer. Its output shows in the log and stays in
``articula_<model>.module.log`` in the temporary folder.

When the module can't be built (no podman or docker, or the build fails), the export fails and says why, in
Paperboat's words (with no podman or docker: install podman), and writes no ``.pst``: a station runs from its
module, in Simplicial and in Julix (through JulixBase.jl) alike
(`paperboat#301 <https://github.com/paperboatlab/paperboat/issues/301>`_),
so a ``.pst`` always carries one. Nothing half-built is left behind. Until Articula 0.2.0 an
export without a module still wrote the ``.pst`` and said so in its notes.

The module is built from the station's ``main.cpp`` and ``domain/``, the external functions' C included.

No FMU path
~~~~~~~~~~~

In Articula 0.3 and older a model the equations path couldn't take went into the station as an FMU
(**Path** ``FMU``, ``--path fmu``); from 0.2.0 such a station was never packed, only started in
Simplicial on this computer. From Articula 0.4.0 there is no FMU path
(`articula#186 <https://github.com/paperboatlab/articula/issues/186>`_): a station runs as WebAssembly, in
Simplicial and in Julix through JulixBase.jl, and an FMU is native code, loaded from its binary for one
computer, which a module can't do. The dialog's **Path** is Auto or Equations, and Auto is the equations path. ``--path fmu`` is
refused and says so (*there is no FMU path any more: … Export on the equations path: --path auto or ode*).
A model the equations path can't take yet isn't a station until it can; export it as an FMU (**FMU**,
``--as fmu``) for another FMI tool instead.

**Start in Simplicial** runs the station as ``paperboat run`` does: from Simplicial 0.3.0, in Paperboat's
station host from its module, built in the build image if it isn't already, so it needs podman or docker here and
no compiler. Simplicial 0.2 and older compile the station for this computer, with CMake and a C++ compiler.

An FMU-path .pst from Articula 0.1
^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^

A ``.pst`` made on the FMU path by Articula 0.1 carries the model as an FMU and no station module, so it
can't run from a module. Export it again on the equations path, from a terminal::

   articula export --from-pst stations/Ends.pst

It reads the model from the package (its ``modelica/`` folder, with the station's ``station.toml``,
``descriptor.toml`` and ``README.md``, so the station keeps its name, props, inputs and outputs, and a flow
saved against it still opens on it), exports it as Station on the equations path and writes the new
``.pst`` in its place, keeping the old one beside it as ``Ends.old.pst`` (it says both paths); ``--out <file>`` writes it
elsewhere, and leaves the old one as it is (a file already there stops it, unless ``--replace``). An old package it
kept is never written over: run in place again, an ``Ends.old.pst`` there already stops it, as it is the original;
with ``--replace`` it converts again, keeps ``Ends.old.pst`` and sets the current one aside numbered, as
``Ends.old-2.pst``, then ``Ends.old-3.pst``. A station packed on the equations path converts the same way. A model the equations path can't take
yet is refused with its reason, as any export is. A station folder an FMU-path export left (a ``fmu/``
folder, a ``native = "…"`` line in ``station.toml``) is made over the same way when a model is exported
into it again.

Import
------

An import changes the open model, so **Edit ▸ Undo** takes it back, and nothing is saved until you save.
It reads a file in the workspace.

.. list-table::
   :header-rows: 1
   :widths: 18 82

   * - Kind
     - What it does
   * - Parameters
     - Sets a component's modifiers, or the model's own parameters, from a ``.toml`` or ``.json`` (an
       identification's results). The preview lists each parameter the file has, its value now and from
       the file; the ones that differ are set.
   * - Data table
     - Adds a ``CombiTimeTable`` that plays a ``.csv`` back: time is the first column, the outputs the
       columns chosen, held, linear or smooth between rows. Its file is written as
       ``Modelica.Utilities.Files.loadResource("modelica://<Model>/…")``, a path from the model's own
       folder, so the model runs wherever omc does and the ``.mo`` stays portable. A table read from a
       file can't be in a station (its module has no file access), so a model with one isn't a station
       (`articula#231 <https://github.com/paperboatlab/articula/issues/231>`_).
   * - Linear model
     - Adds a block from a ``.toml``'s matrices: ``K`` alone becomes a ``MatrixGain`` with u = −K x (a state
       feedback designed in Julix), ``A``, ``B``, ``C`` and ``D`` a ``StateSpace``.
   * - FMU
     - Not yet (`articula#40 <https://github.com/paperboatlab/articula/issues/40>`_).

The run notch: a station for Simplicial
---------------------------------------

The run notch's **⋯** has the station's two items (one that can't run yet is greyed and says why, whole, beside it): **Export station…** opens this dialog on Station (the ``.pst`` goes
into the workspace, as any export), and **Start in Simplicial** builds the station, starts it on a free
port and opens Simplicial on it, on the station's starter flow (**Open in Simplicial** opens it again,
**Restart the station** rebuilds, **Stop the station** ends it), writing no file of yours. Both generate into ``<tmp>/articula_<model>`` and
run Simplicial's ``paperboat pack`` or ``paperboat run`` there, through ``$PAPERBOAT_BIN`` or
``paperboat`` on PATH, so Simplicial must be installed (``paperboat app install simplicial``). The export
builds the station's module in Paperboat's build image (`Building the module`_), with podman or docker;
**Start in Simplicial** runs it from that module in Paperboat's station host (Simplicial 0.3.0 and newer; 0.2
and older compile it on this computer, with CMake and a C++ compiler, as `No FMU path`_ says). The first
build of a station takes a minute or so; a model with MultiBody shapes is first built
by omc once to find its shapes, which takes longer. Linear
station packs the same way.

A model with MultiBody shapes (bodies, joints) draws them on the station's 3D view in
Simplicial, as Articula's own 3D view does, and they move with the run. A model without shapes has no
3D scene. The shapes are the ones omc's own animation has (``-d=visxml``), each placed,
turned and sized from the model's variables at the state the run is at, from the
station's own equations, the same pass that gives its outputs. The
camera starts on the shapes as they are at the start. A box, sphere or cylinder draws as itself; a cone,
pipe, gear wheel or spring as a cylinder of its length and width, and a CAD file as its box. A shape whose
value the equations don't have draws it as 0, and the export's notes name it. MultiBody models are often
torn systems (above); QA's motor turning an arm and sliding a block on a spring exports on the equations
path and draws what OpenModelica's animation draws.

In the station, the model's parameters (a ``parameter Real C1F``) are props of its Station object,
edited on the Station page; the Flow block carries only the inputs and outputs. The station's name, in its
``station.toml``, is the model's short name in kebab case (``MotorMSD`` is ``motor-msd``), and the station
announces that same name as its engine, so Simplicial opens a flow saved on it without asking. See the
`Simplicial manual <https://paperboatlab.org/apps/simplicial/>`_ for running it.

A parameter bound to a prop follows it, however deep: in a ``LimPID`` with ``yMax = umax``, changing
``umax`` changes the limit. omc evaluates a parameter that decides the model's structure, and every
parameter its binding reads, up to the model's own (``LimPID`` checks ``y_start`` against ``yMax`` in an
``if``, so it would evaluate ``umax``). The export keeps the model's own such Real parameters props, by
building from a copy of the class that marks them ``annotation(Evaluate = false)``; your model and its
file stay as they are (the copy, ``<Model>__articula_station`` beside it, goes when the export ends, also
when it is cancelled). One omc must evaluate all the same (a conditional component's condition), or an
Integer or Boolean one, is fixed at its value in the station: it is no prop, and the export's notes name
it, so change it in the model and export again.
