# Runs

A run builds the model into a program and then runs it. Building takes most of the time.

## Why it works this way

A built program can run again with other parameter values, so trying values is quick.

## In practice

- **Simulate** builds and runs. **Re-simulate** runs the last build with new values, and does not compile.
- Changing the text, the times, the intervals, the tolerance, the input signals or the result format builds again.
- A run is kept as a chip on the plot, the last six for each model.
- With **Keep in the model** on, the setup is written as `experiment` and `__OpenModelica_simulationFlags` annotations, so OpenModelica's editor and another computer read the same. Off, it is kept in your browser.

## See also

- [[guides/run/change-parameters|Change parameters and run again]]
- [[reference/simulation-settings|Simulation settings]]
