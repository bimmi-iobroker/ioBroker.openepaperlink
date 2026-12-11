# Installation

[Back to the overview](README.md) | Previous: [Requirements](01-requirements.md) | Next:
[Instance and access points](03-instance-and-access-points.md)

The adapter is in the beta repository of ioBroker ("Beta (latest)"). It appears in the stable repository as soon as a
version is taken over there.

## Switch on the beta repository

1. In the admin, click **System** in the menu on the left.
2. In the tab **General settings**, choose **Beta (latest)** for **Active repository**.
3. Save and close the window.

The beta repository shows the newest published version of every adapter. If you want to install only stable versions
otherwise, switch back to **Stable (default)** after the installation. An update of this adapter then appears again only
when you switch on the beta repository or when the adapter is in stable.

## Install the adapter

1. Open **Adapters** in the menu on the left.
2. Enter `openepaperlink` in the search field.
3. On the card **OpenEPaperLink**, press the plus sign (**Add instance**).
4. After the installation, the admin creates an instance `openepaperlink.0` and opens its settings. If it does not, see
   [Create an instance](03-instance-and-access-points.md#create-an-instance).

## Update

A new version appears under **Adapters** with an update hint on the card. The update keeps layouts, assignments and
settings. The changes of every version are in the [Changelog](../../README.md#changelog).

## Uninstall

Under **Adapters**, choose the trash can on the card **OpenEPaperLink**. All objects of the adapter are lost, including
the layouts in the file storage `openepaperlink.0.layouts`. Export important layouts in the editor first (see
[Layout editor](05-layout-editor.md#export-and-import)). The tags keep their last content. The AP sends them nothing new
until you choose another content type at the AP.
