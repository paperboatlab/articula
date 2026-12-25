# Set up OpenModelica

OpenModelica is the program that reads, checks and solves your models; Articula is the window around it. On most computers there is nothing to do: Paperboat downloads OpenModelica together with Articula and runs it in a container, a closed box that brings everything it needs. This page shows what the computer must have for that, and how to see whether it works.

> [!note] Picture: articula-set-up-openmodelica-runtime-key
> **Shows:** the list that the OpenModelica key opens.
> **State:** the example *04 DC motor* copied to a folder `motor`, `DCMotor` open; OpenModelica runs in a container; its key in the bar pressed.
> **Crop:** the right end of the bar and the list below it.
> **Alt:** A list with OpenModelica, its version and how it runs.
> **Caption:** The key in the bar shows the version of OpenModelica and where it runs.

## Let it run in a container

1. Install a program that runs containers: [Podman](https://podman.io/) or Docker. On Linux it is in the software of your system.
2. Install Articula in the Launcher. OpenModelica is downloaded with it, and takes about 1.7 GB of disk.
3. Open Articula and press the key **Runtimes** at the top right. It lists **OpenModelica** with its version, and says how it runs, for example `session · podman`.

The first start takes longer than the later ones.

To have OpenModelica ready before you need it, for example before you travel, run `paperboat runtime pull omc` in a terminal. The runtime is called `omc` after OpenModelica's compiler.

## Use the OpenModelica of your computer

Without Podman and Docker, Articula uses the `omc` it finds on your `PATH`, from an installation of [OpenModelica](https://openmodelica.org/) that you made yourself. Everything works the same way, with two differences: the version is the one you installed, and the code of a model runs without the walls of a container around it.

## On a Mac

OpenModelica has no official release for the Mac, so there it runs in Podman. Podman in turn needs a small virtual machine, which you make once; the Paperboat guide shows how to [set up a Mac](pb:paperboat/guides/install/macos). After that Paperboat starts the machine when Articula needs it, and stops it again when nothing uses it.

Colima works in place of Podman, but Paperboat doesn't start it for you. Docker Desktop is expected to work in the same way and hasn't been tested.

## See what runs, and change it

- The key at the top right shows whether OpenModelica is idle, at work or stopped. **Libraries…** in its list opens the installed libraries.
- The page **Articula** of Settings shows the exact version.
- {menu}`Model > Manage runtimes…` opens the Launcher, where you [stop a runtime, free its disk space or fetch it again](pb:paperboat/guides/launcher/runtimes).

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| The first start takes minutes | OpenModelica is being downloaded. It happens once. |
| *Podman needs its virtual machine* | You are on a Mac without one. Choose **Make the machine** in the message. |
| *OpenModelica runs on this computer, not in a container* | Podman or Docker is installed but can't run. The message says why. |
| *OpenModelica stopped* | It crashed or ran out of memory. Your next action starts it again, with the same files. Its last words are in the **Log** tab of the Console ({kbd}`` Ctrl ` ``). |

## See also

- **Topics:** [[guides/organise/manage-libraries|Install Modelica libraries]], [[guides/run/simulate|Simulate a model]]
- **Concepts:** [[concepts/openmodelica|OpenModelica and Articula]], [Runtimes and containers](pb:paperboat/concepts/runtimes)
